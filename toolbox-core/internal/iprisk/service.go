package iprisk

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

const (
	cacheSubDir    = "ip_cache"
	cacheTTL       = 24 * time.Hour
	browserUA      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
	requestTimeout = 8 * time.Second
)

var (
	ipAPIEndpoint      = "http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,isp,org,as,timezone,query"
	ipWhoIsEndpoint    = "https://ipwho.is/"
	ipSBEndpoint       = "https://api.ip.sb/geoip"
	scamalyticsBaseURL = "https://scamalytics.com/ip/"
)

// Service 提供出口 IP 查询与 Scamalytics 风险评分（带本地文件缓存）。
type Service struct {
	proxyMgr *nodeproxy.Manager
	cacheDir string
	nowFn    func() time.Time
}

// NewService 创建 IP 与风险检测服务。
func NewService(dataDir string, proxyMgr *nodeproxy.Manager) *Service {
	cacheDir := ""
	if dataDir != "" {
		cacheDir = filepath.Join(dataDir, cacheSubDir)
	}
	return &Service{
		proxyMgr: proxyMgr,
		cacheDir: cacheDir,
		nowFn:    time.Now,
	}
}

func (s *Service) clientForHandle(h *nodeproxy.DialerHandle) *http.Client {
	tr := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return h.Dial(ctx, network, addr)
		},
		TLSHandshakeTimeout: requestTimeout,
	}
	return &http.Client{
		Transport: tr,
		Timeout:   requestTimeout,
	}
}

// Detect 查询当前（或指定）出站节点的出口 IP 归属与风险评分。
func (s *Service) Detect(ctx context.Context, proxyName string, withRisk, force bool) CheckResult {
	if s.proxyMgr == nil {
		return CheckResult{Error: "proxy manager not initialized"}
	}
	var h *nodeproxy.DialerHandle
	var err error
	if strings.TrimSpace(proxyName) == "" {
		h, err = s.proxyMgr.ResolveRuleDialer(ctx)
	} else {
		h, err = s.proxyMgr.ResolveDialer(ctx, proxyName)
	}
	if err != nil {
		return CheckResult{Error: err.Error()}
	}
	defer h.Close()

	client := s.clientForHandle(h)
	if tr, ok := client.Transport.(*http.Transport); ok {
		defer tr.CloseIdleConnections()
	}

	info, err := s.fetchIPInfo(ctx, client)
	if err != nil {
		return CheckResult{Error: err.Error()}
	}

	res := CheckResult{Info: info}
	if withRisk && isPublicIP(info.IP) {
		if risk, err := s.queryRiskWithClient(ctx, client, info.IP, force); err == nil {
			res.Risk = risk
		}
	}
	return res
}

// QueryRisk 单独查询或强制刷新指定 IP 的风险评分。
func (s *Service) QueryRisk(ctx context.Context, ip, proxyName string, force bool) (*RiskInfo, error) {
	ip = strings.TrimSpace(ip)
	if !isPublicIP(ip) {
		return nil, fmt.Errorf("invalid or non-public IP: %s", ip)
	}
	if !force {
		if cached := s.readCache(ip); cached != nil {
			return cached, nil
		}
	}
	if s.proxyMgr == nil {
		return nil, errors.New("proxy manager not initialized")
	}
	var h *nodeproxy.DialerHandle
	var err error
	if strings.TrimSpace(proxyName) == "" {
		h, err = s.proxyMgr.ResolveRuleDialer(ctx)
	} else {
		h, err = s.proxyMgr.ResolveDialer(ctx, proxyName)
	}
	if err != nil {
		return nil, err
	}
	defer h.Close()

	client := s.clientForHandle(h)
	if tr, ok := client.Transport.(*http.Transport); ok {
		defer tr.CloseIdleConnections()
	}
	return s.queryRiskWithClient(ctx, client, ip, force)
}

func (s *Service) queryRiskWithClient(ctx context.Context, client *http.Client, ip string, force bool) (*RiskInfo, error) {
	if !force {
		if cached := s.readCache(ip); cached != nil {
			return cached, nil
		}
	}
	target := scamalyticsBaseURL + url.PathEscape(ip)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", browserUA)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("scamalytics returned status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return nil, err
	}
	risk, err := ParseScamalyticsHTML(ip, string(body))
	if err != nil {
		return nil, err
	}
	risk.CheckedAt = s.nowFn().UTC().Format(time.RFC3339)
	risk.Cached = false
	s.writeCache(risk)
	return risk, nil
}

func (s *Service) fetchIPInfo(ctx context.Context, client *http.Client) (*IPInfo, error) {
	type providerFn func(context.Context, *http.Client) (*IPInfo, error)
	providers := []providerFn{
		s.fetchIPAPI,
		s.fetchIPWhoIs,
		s.fetchIPSB,
	}
	var lastErr error
	for _, fn := range providers {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		info, err := fn(ctx, client)
		if err == nil && info != nil && info.IP != "" {
			return info, nil
		}
		if err != nil {
			lastErr = err
		}
	}
	if lastErr == nil {
		lastErr = errors.New("all IP detection sources failed")
	}
	return nil, lastErr
}

func (s *Service) fetchJSON(ctx context.Context, client *http.Client, endpoint string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", browserUA)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("status %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(dst)
}

func (s *Service) fetchIPAPI(ctx context.Context, client *http.Client) (*IPInfo, error) {
	var raw struct {
		Status      string `json:"status"`
		Country     string `json:"country"`
		CountryCode string `json:"countryCode"`
		RegionName  string `json:"regionName"`
		City        string `json:"city"`
		ISP         string `json:"isp"`
		Org         string `json:"org"`
		AS          string `json:"as"`
		Timezone    string `json:"timezone"`
		Query       string `json:"query"`
	}
	if err := s.fetchJSON(ctx, client, ipAPIEndpoint, &raw); err != nil {
		return nil, err
	}
	if raw.Status != "success" || raw.Query == "" {
		return nil, errors.New("ip-api returned non-success")
	}
	asn := raw.AS
	if idx := strings.IndexByte(asn, ' '); idx > 0 {
		asn = asn[:idx]
	}
	return &IPInfo{
		IP:          raw.Query,
		CountryCode: strings.ToUpper(raw.CountryCode),
		Country:     raw.Country,
		Region:      raw.RegionName,
		City:        raw.City,
		ISP:         raw.ISP,
		Org:         raw.Org,
		ASN:         asn,
		Timezone:    raw.Timezone,
		Source:      "ip-api.com",
	}, nil
}

func (s *Service) fetchIPWhoIs(ctx context.Context, client *http.Client) (*IPInfo, error) {
	var raw struct {
		Success     bool   `json:"success"`
		IP          string `json:"ip"`
		Country     string `json:"country"`
		CountryCode string `json:"country_code"`
		Region      string `json:"region"`
		City        string `json:"city"`
		Connection  struct {
			ASN int    `json:"asn"`
			Org string `json:"org"`
			ISP string `json:"isp"`
		} `json:"connection"`
		Timezone struct {
			ID string `json:"id"`
		} `json:"timezone"`
	}
	if err := s.fetchJSON(ctx, client, ipWhoIsEndpoint, &raw); err != nil {
		return nil, err
	}
	if !raw.Success || raw.IP == "" {
		return nil, errors.New("ipwho.is failed")
	}
	asn := ""
	if raw.Connection.ASN > 0 {
		asn = fmt.Sprintf("AS%d", raw.Connection.ASN)
	}
	return &IPInfo{
		IP:          raw.IP,
		CountryCode: strings.ToUpper(raw.CountryCode),
		Country:     raw.Country,
		Region:      raw.Region,
		City:        raw.City,
		ISP:         raw.Connection.ISP,
		Org:         raw.Connection.Org,
		ASN:         asn,
		Timezone:    raw.Timezone.ID,
		Source:      "ipwho.is",
	}, nil
}

func (s *Service) fetchIPSB(ctx context.Context, client *http.Client) (*IPInfo, error) {
	var raw struct {
		IP          string `json:"ip"`
		Country     string `json:"country"`
		CountryCode string `json:"country_code"`
		Region      string `json:"region"`
		City        string `json:"city"`
		ISP         string `json:"isp"`
		ASN         int    `json:"asn"`
		Org         string `json:"asn_organization"`
		Timezone    string `json:"timezone"`
	}
	if err := s.fetchJSON(ctx, client, ipSBEndpoint, &raw); err != nil {
		return nil, err
	}
	if raw.IP == "" {
		return nil, errors.New("api.ip.sb failed")
	}
	asn := ""
	if raw.ASN > 0 {
		asn = fmt.Sprintf("AS%d", raw.ASN)
	}
	return &IPInfo{
		IP:          raw.IP,
		CountryCode: strings.ToUpper(raw.CountryCode),
		Country:     raw.Country,
		Region:      raw.Region,
		City:        raw.City,
		ISP:         raw.ISP,
		Org:         raw.Org,
		ASN:         asn,
		Timezone:    raw.Timezone,
		Source:      "api.ip.sb",
	}, nil
}

func isPublicIP(ipStr string) bool {
	addr, err := netip.ParseAddr(strings.TrimSpace(ipStr))
	if err != nil {
		return false
	}
	return !addr.IsLoopback() && !addr.IsPrivate() && !addr.IsUnspecified() && !addr.IsLinkLocalUnicast() && !addr.IsMulticast()
}

func sanitizeCacheKey(ip string) string {
	r := strings.NewReplacer(":", "_", "/", "_", "\\", "_", "..", "_")
	return "risk_" + r.Replace(ip) + ".json"
}

func (s *Service) readCache(ip string) *RiskInfo {
	if s.cacheDir == "" {
		return nil
	}
	raw, err := os.ReadFile(filepath.Join(s.cacheDir, sanitizeCacheKey(ip)))
	if err != nil {
		return nil
	}
	var cached RiskInfo
	if err := json.Unmarshal(raw, &cached); err != nil {
		return nil
	}
	checkedAt, err := time.Parse(time.RFC3339, cached.CheckedAt)
	if err != nil || s.nowFn().Sub(checkedAt) > cacheTTL {
		return nil
	}
	cached.Cached = true
	return &cached
}

func (s *Service) writeCache(risk *RiskInfo) {
	if s.cacheDir == "" || risk == nil || risk.IP == "" {
		return
	}
	if err := os.MkdirAll(s.cacheDir, 0o755); err != nil {
		return
	}
	data, err := json.MarshalIndent(risk, "", "  ")
	if err != nil {
		return
	}
	target := filepath.Join(s.cacheDir, sanitizeCacheKey(risk.IP))
	tmp := target + ".tmp"
	if os.WriteFile(tmp, data, 0o600) == nil {
		_ = os.Rename(tmp, target)
	}
}
