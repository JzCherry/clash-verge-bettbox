package nodeproxy

import (
	"bufio"
	"context"
	"crypto/tls"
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
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/metacubex/mihomo/adapter"
	"github.com/metacubex/mihomo/component/dialer"
	"github.com/metacubex/mihomo/component/proxydialer"
	"github.com/metacubex/mihomo/component/resolver"
	"github.com/metacubex/mihomo/constant"
	"gopkg.in/yaml.v3"

	"verge-toolbox/internal/clashapi"
)

var (
	// ErrProxyNotFound 表示在当前配置与运行代理中未找到指定节点。
	ErrProxyNotFound = errors.New("proxy not found")
	// ErrProxyRejected 表示目标节点或规则为 REJECT。
	ErrProxyRejected = errors.New("proxy rejected")
)

// OutboundGroup 表示策略组摘要。
type OutboundGroup struct {
	Name string   `json:"name"`
	Type string   `json:"type"`
	Now  string   `json:"now"`
	All  []string `json:"all"`
}

// OutboundNode 表示单个可用出站节点摘要。
type OutboundNode struct {
	Name   string   `json:"name"`
	Type   string   `json:"type"`
	UDP    bool     `json:"udp"`
	Delay  int      `json:"delay"`
	Groups []string `json:"groups,omitempty"`
}

// OutboundsSnapshot 表示当前 Clash 内核中的策略组与节点视图。
type OutboundsSnapshot struct {
	CoreRunning  bool            `json:"core_running"`
	MixedPort    int             `json:"mixed_port"`
	DefaultGroup string          `json:"default_group,omitempty"`
	DefaultNode  string          `json:"default_node,omitempty"`
	Groups       []OutboundGroup `json:"groups"`
	Nodes        []OutboundNode  `json:"nodes"`
}

// DialerHandle 封装单次测速或检测任务的独立拨号能力与清理句柄。
type DialerHandle struct {
	Direct     bool
	Chains     []string
	SupportUDP bool
	Dial       func(ctx context.Context, network, address string) (net.Conn, error)
	ListenUDP  func(ctx context.Context, address string) (net.PacketConn, net.Addr, error)
	Close      func()
}

// Manager 负责查询 Clash 运行时出站并按需实例化独立 Mihomo 节点拨号器。
type Manager struct {
	mu         sync.RWMutex
	apiClient  *clashapi.Client
	configPath string
}

// NewManager 创建节点管理器（仅配置 HTTP 地址）。
func NewManager(clashAPI, secret, configPath string) *Manager {
	return NewManagerWithClient(clashapi.NewClient(clashAPI, secret), configPath)
}

// NewManagerWithClient 使用指定 clashapi.Client 创建节点管理器（支持 IPC + HTTP）。
func NewManagerWithClient(client *clashapi.Client, configPath string) *Manager {
	if client == nil {
		client = clashapi.NewClient("", "")
	}
	mgr := &Manager{
		apiClient:  client,
		configPath: configPath,
	}
	if strings.TrimSpace(configPath) != "" {
		ConfigureDirectBypass(configPath, "", "")
	}
	return mgr
}

// InitNetworkBypass initializes TUN bypass & direct DNS from runtime config.
func (m *Manager) InitNetworkBypass(ctx context.Context) {
	m.syncNetworkBypass(ctx, nil)
}

// UpdateContext 更新 Mihomo API 与运行时配置文件路径。
func (m *Manager) UpdateContext(clashAPI, secret, configPath string) {
	m.UpdateContextWithIPC(clashAPI, secret, configPath, m.apiClient.IPCPaths()...)
}

// UpdateContextWithIPC 更新 Mihomo API、IPC 路径与运行时配置文件路径。
func (m *Manager) UpdateContextWithIPC(clashAPI, secret, configPath string, ipcPaths ...string) {
	m.apiClient.UpdateContext(clashAPI, secret, ipcPaths...)
	m.mu.Lock()
	if configPath != "" {
		m.configPath = configPath
	}
	m.mu.Unlock()
	if strings.TrimSpace(configPath) != "" {
		ConfigureDirectBypass(configPath, "", "")
	}
}

func (m *Manager) syncNetworkBypass(ctx context.Context, cfg *clashConfigResp) {
	cfgPath := m.configPathSnapshot()
	var resolvedCfg clashConfigResp
	if cfg != nil {
		resolvedCfg = *cfg
	} else {
		_ = m.fetchAPIJSON(ctx, "/configs", &resolvedCfg)
	}
	ConfigureDirectBypass(cfgPath, resolvedCfg.InterfaceName, resolvedCfg.Tun.Device)
}

func (m *Manager) configPathSnapshot() string {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.configPath
}

type clashConfigResp struct {
	Port          int    `json:"port"`
	MixedPort     int    `json:"mixed-port"`
	Mode          string `json:"mode"`
	InterfaceName string `json:"interface-name"`
	Tun           struct {
		Enable bool   `json:"enable"`
		Device string `json:"device"`
	} `json:"tun"`
}

type clashProxyDelay struct {
	Delay int `json:"delay"`
}

type clashProxyItem struct {
	Name    string            `json:"name"`
	Type    string            `json:"type"`
	Now     string            `json:"now"`
	All     []string          `json:"all"`
	UDP     bool              `json:"udp"`
	History []clashProxyDelay `json:"history"`
}

type clashProxiesResp struct {
	Proxies map[string]clashProxyItem `json:"proxies"`
}

func (m *Manager) fetchAPIJSON(ctx context.Context, path string, target any) error {
	return m.apiClient.GetJSON(ctx, path, target)
}

func isGroupType(t string) bool {
	switch strings.ToLower(t) {
	case "selector", "urltest", "fallback", "loadbalance", "relay":
		return true
	default:
		return false
	}
}

func isBuiltinPseudo(name, proxyType string) bool {
	upper := strings.ToUpper(strings.TrimSpace(name))
	lowerType := strings.ToLower(strings.TrimSpace(proxyType))
	if upper == "DIRECT" || lowerType == "direct" {
		return false
	}
	if upper == "REJECT" ||
		upper == "REJECT-DROP" ||
		upper == "PASS" ||
		upper == "PASS-RULE" ||
		upper == "COMPATIBLE" ||
		upper == "GLOBAL" ||
		upper == "DNS" ||
		strings.HasPrefix(upper, "REJECT-") ||
		strings.HasPrefix(upper, "PASS-") {
		return true
	}
	switch lowerType {
	case "reject", "rejectdrop", "pass", "compatible", "dns":
		return true
	default:
		return false
	}
}

// ListOutbounds 获取当前所有策略组与可用节点列表。
func (m *Manager) ListOutbounds(ctx context.Context) OutboundsSnapshot {
	snap := OutboundsSnapshot{
		Groups: []OutboundGroup{},
		Nodes:  []OutboundNode{},
	}

	var cfg clashConfigResp
	if err := m.fetchAPIJSON(ctx, "/configs", &cfg); err == nil {
		snap.CoreRunning = true
		if cfg.MixedPort > 0 {
			snap.MixedPort = cfg.MixedPort
		} else if cfg.Port > 0 {
			snap.MixedPort = cfg.Port
		}
	}

	var raw clashProxiesResp
	if err := m.fetchAPIJSON(ctx, "/proxies", &raw); err != nil {
		return snap
	}
	snap.CoreRunning = true

	nodeGroups := map[string][]string{}
	for name, item := range raw.Proxies {
		if len(item.All) > 0 && isGroupType(item.Type) && name != "GLOBAL" {
			snap.Groups = append(snap.Groups, OutboundGroup{
				Name: name,
				Type: item.Type,
				Now:  item.Now,
				All:  item.All,
			})
			for _, member := range item.All {
				nodeGroups[member] = append(nodeGroups[member], name)
			}
		}
	}
	slices.SortFunc(snap.Groups, func(a, b OutboundGroup) int {
		if a.Name == "PROXY" || a.Name == "Proxy" {
			return -1
		}
		if b.Name == "PROXY" || b.Name == "Proxy" {
			return 1
		}
		return strings.Compare(a.Name, b.Name)
	})

	var configuredNodes map[string]map[string]any
	if cfgPath := m.configPathSnapshot(); cfgPath != "" {
		if loaded, loadErr := LoadProxyMappings(cfgPath); loadErr == nil && len(loaded) > 0 {
			configuredNodes = loaded
		}
	}

	for name, item := range raw.Proxies {
		if len(item.All) > 0 || isGroupType(item.Type) || isBuiltinPseudo(name, item.Type) {
			continue
		}
		isDirect := strings.EqualFold(name, "DIRECT") || strings.EqualFold(item.Type, "direct")
		if !isDirect && configuredNodes != nil {
			if _, ok := configuredNodes[name]; !ok {
				continue
			}
		}
		delay := 0
		if n := len(item.History); n > 0 {
			delay = item.History[n-1].Delay
		}
		groups := nodeGroups[name]
		slices.Sort(groups)
		snap.Nodes = append(snap.Nodes, OutboundNode{
			Name:   name,
			Type:   item.Type,
			UDP:    item.UDP,
			Delay:  delay,
			Groups: groups,
		})
	}
	slices.SortFunc(snap.Nodes, func(a, b OutboundNode) int {
		aDirect := strings.EqualFold(a.Name, "DIRECT")
		bDirect := strings.EqualFold(b.Name, "DIRECT")
		if aDirect != bDirect {
			if aDirect {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Name, b.Name)
	})

	cfgPath := m.configPathSnapshot()
	yamlOrder := readProxyGroupOrder(cfgPath)
	matchTarget := readMatchRuleTarget(cfgPath)
	groupName, isDirect := pickDefaultSelectorGroup(cfg.Mode, raw.Proxies, yamlOrder, matchTarget)
	if isDirect {
		snap.DefaultGroup = "DIRECT"
		snap.DefaultNode = "DIRECT"
	} else if groupName != "" {
		snap.DefaultGroup = groupName
		_, leaf := expandGroupChains(raw.Proxies, groupName)
		snap.DefaultNode = leaf
	}
	return snap
}

// ResolveRuleDialer 按系统 Clash 规则（local mixed-port HTTP 代理）建立拨号句柄（若无则回退直连）。
func (m *Manager) ResolveRuleDialer(ctx context.Context) (*DialerHandle, error) {
	var cfg clashConfigResp
	if err := m.fetchAPIJSON(ctx, "/configs", &cfg); err == nil {
		port := cfg.MixedPort
		if port <= 0 {
			port = cfg.Port
		}
		if port > 0 {
			return newHTTPProxyDialer(fmt.Sprintf("127.0.0.1:%d", port), []string{"RULE"}), nil
		}
	}
	if port := readMixedPortFromConfig(m.configPathSnapshot()); port > 0 {
		return newHTTPProxyDialer(fmt.Sprintf("127.0.0.1:%d", port), []string{"RULE"}), nil
	}
	return newDirectDialer([]string{"DIRECT"}), nil
}

// ResolveDialer 解析指定出站（"" 跟随系统主「节点选择」策略组当前选中的节点，"DIRECT" 本机直连，其余为指定节点或策略组）为独立拨号句柄。
func (m *Manager) ResolveDialer(ctx context.Context, proxyName string) (*DialerHandle, error) {
	proxyName = strings.TrimSpace(proxyName)
	if strings.EqualFold(proxyName, "DIRECT") {
		return newDirectDialer([]string{"DIRECT"}), nil
	}
	if strings.HasPrefix(strings.ToUpper(proxyName), "REJECT") {
		return nil, ErrProxyRejected
	}

	var cfg clashConfigResp
	var proxiesResp clashProxiesResp
	hasProxies := false
	hasCfg := false
	if err := m.fetchAPIJSON(ctx, "/configs", &cfg); err == nil {
		hasCfg = true
	}
	if hasCfg {
		m.syncNetworkBypass(ctx, &cfg)
	} else {
		m.syncNetworkBypass(ctx, nil)
	}

	// 空出站名：优先解析主选择器（「节点选择」/ MATCH 目标等）当前选中的节点直接拨号（不走 Clash 分流规则），失败时回退 mixed-port
	if proxyName == "" {
		if err := m.fetchAPIJSON(ctx, "/proxies", &proxiesResp); err == nil && len(proxiesResp.Proxies) > 0 {
			hasProxies = true
		}
		if hasProxies {
			cfgPath := m.configPathSnapshot()
			groupName, isDirect := pickDefaultSelectorGroup(cfg.Mode, proxiesResp.Proxies, readProxyGroupOrder(cfgPath), readMatchRuleTarget(cfgPath))
			if isDirect {
				return newDirectDialer([]string{"DIRECT"}), nil
			}
			if groupName != "" {
				if h, err := m.resolveGroupOrLeafDialer(groupName, proxiesResp.Proxies); err == nil {
					return h, nil
				} else if errors.Is(err, ErrProxyRejected) {
					return nil, err
				}
			}
		}
		return m.ResolveRuleDialer(ctx)
	}

	if err := m.fetchAPIJSON(ctx, "/proxies", &proxiesResp); err == nil && len(proxiesResp.Proxies) > 0 {
		return m.resolveGroupOrLeafDialer(proxyName, proxiesResp.Proxies)
	}
	return m.resolveGroupOrLeafDialer(proxyName, nil)
}

func (m *Manager) resolveGroupOrLeafDialer(proxyName string, proxies map[string]clashProxyItem) (*DialerHandle, error) {
	// 展开策略组到最终叶节点
	chains := []string{proxyName}
	leafName := proxyName
	if len(proxies) > 0 {
		chains, leafName = expandGroupChains(proxies, proxyName)
	}
	if strings.EqualFold(leafName, "DIRECT") {
		return newDirectDialer(chains), nil
	}
	if strings.HasPrefix(strings.ToUpper(leafName), "REJECT") {
		return nil, ErrProxyRejected
	}

	configPath := m.configPathSnapshot()
	if configPath == "" {
		return nil, fmt.Errorf("%w: runtime config path not set", ErrProxyNotFound)
	}
	nodeMap, err := LoadProxyMappings(configPath)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrProxyNotFound, err)
	}

	var closers []constant.Proxy
	visiting := map[string]bool{}
	parsed, err := buildMihomoProxy(leafName, nodeMap, proxies, visiting, &closers)
	if err != nil {
		for _, c := range closers {
			_ = c.Close()
		}
		return nil, err
	}

	return &DialerHandle{
		Direct:     false,
		Chains:     chains,
		SupportUDP: parsed.SupportUDP(),
		Dial: func(dialCtx context.Context, network, address string) (net.Conn, error) {
			meta := &constant.Metadata{
				NetWork: constant.TCP,
				Type:    constant.INNER,
				DNSMode: constant.DNSNormal,
				Process: constant.MihomoName,
				InName:  "Toolbox",
			}
			if strings.HasPrefix(strings.ToLower(network), "udp") {
				meta.NetWork = constant.UDP
			}
			if err := meta.SetRemoteAddress(address); err != nil {
				return nil, err
			}
			return parsed.DialContext(dialCtx, meta)
		},
		ListenUDP: func(udpCtx context.Context, address string) (net.PacketConn, net.Addr, error) {
			host, portStr, err := net.SplitHostPort(address)
			if err != nil {
				return nil, nil, err
			}
			port, err := strconv.ParseUint(portStr, 10, 16)
			if err != nil {
				return nil, nil, err
			}
			ip, err := resolveIPv4ForUDP(udpCtx, host)
			if err != nil {
				return nil, nil, err
			}
			addrPort := netip.AddrPortFrom(ip, uint16(port))
			meta := &constant.Metadata{
				NetWork: constant.UDP,
				Type:    constant.INNER,
				DNSMode: constant.DNSNormal,
				Process: constant.MihomoName,
				InName:  "Toolbox",
				Host:    host,
				DstIP:   ip,
				DstPort: uint16(port),
			}
			pc, err := parsed.ListenPacketContext(udpCtx, meta)
			if err != nil {
				return nil, nil, err
			}
			return pc, net.UDPAddrFromAddrPort(addrPort), nil
		},
		Close: func() {
			for i := len(closers) - 1; i >= 0; i-- {
				_ = closers[i].Close()
			}
		},
	}, nil
}

func resolveIPv4ForUDP(ctx context.Context, host string) (netip.Addr, error) {
	if addr, err := netip.ParseAddr(host); err == nil {
		return addr.Unmap(), nil
	}
	if resolver.DefaultResolver != nil {
		if ips, err := resolver.DefaultResolver.LookupIPv4(ctx, host); err == nil && len(ips) > 0 {
			return ips[0], nil
		}
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
	if err != nil || len(addrs) == 0 {
		if err == nil {
			err = fmt.Errorf("no IPv4 resolved for %s", host)
		}
		return netip.Addr{}, err
	}
	return addrs[0].Unmap(), nil
}

func expandGroupChains(proxies map[string]clashProxyItem, start string) ([]string, string) {
	chains := []string{start}
	current := start
	visited := map[string]bool{start: true}
	for {
		item, ok := proxies[current]
		if !ok || len(item.All) == 0 || item.Now == "" {
			return chains, current
		}
		next := item.Now
		if visited[next] {
			return chains, current
		}
		visited[next] = true
		chains = append(chains, next)
		current = next
	}
}

func newDirectDialer(chains []string) *DialerHandle {
	return &DialerHandle{
		Direct:     true,
		Chains:     chains,
		SupportUDP: true,
		Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
			dialCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			return dialer.DialContext(dialCtx, network, address)
		},
		ListenUDP: func(ctx context.Context, address string) (net.PacketConn, net.Addr, error) {
			host, portStr, err := net.SplitHostPort(address)
			if err != nil {
				return nil, nil, err
			}
			port, err := strconv.ParseUint(portStr, 10, 16)
			if err != nil {
				return nil, nil, err
			}
			ip, err := resolveIPv4ForUDP(ctx, host)
			if err != nil {
				return nil, nil, err
			}
			rAddrPort := netip.AddrPortFrom(ip, uint16(port))
			pc, err := dialer.ListenPacket(ctx, "udp", ":0", rAddrPort)
			if err != nil {
				return nil, nil, err
			}
			return pc, net.UDPAddrFromAddrPort(rAddrPort), nil
		},
		Close: func() {},
	}
}

func newHTTPProxyDialer(proxyAddr string, chains []string) *DialerHandle {
	d := &net.Dialer{Timeout: 10 * time.Second}
	return &DialerHandle{
		Direct:     false,
		Chains:     chains,
		SupportUDP: false,
		Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
			conn, err := d.DialContext(ctx, "tcp", proxyAddr)
			if err != nil {
				return nil, err
			}
			req := &http.Request{
				Method: http.MethodConnect,
				URL:    &url.URL{Opaque: address},
				Host:   address,
				Header: make(http.Header),
			}
			if deadline, ok := ctx.Deadline(); ok {
				_ = conn.SetDeadline(deadline)
				defer func() { _ = conn.SetDeadline(time.Time{}) }()
			}
			if err := req.Write(conn); err != nil {
				_ = conn.Close()
				return nil, err
			}
			br := bufio.NewReader(conn)
			resp, err := http.ReadResponse(br, req)
			if err != nil {
				_ = conn.Close()
				return nil, err
			}
			_ = resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				_ = conn.Close()
				return nil, fmt.Errorf("proxy CONNECT %s failed: %s", address, resp.Status)
			}
			if br.Buffered() > 0 {
				return &bufferedConn{Conn: conn, reader: br}, nil
			}
			return conn, nil
		},
		Close: func() {},
	}
}

type bufferedConn struct {
	net.Conn
	reader *bufio.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) {
	return b.reader.Read(p)
}

func buildMihomoProxy(
	name string,
	nodeMap map[string]map[string]any,
	proxies map[string]clashProxyItem,
	visiting map[string]bool,
	closers *[]constant.Proxy,
) (constant.Proxy, error) {
	if visiting[name] {
		return nil, fmt.Errorf("circular dialer-proxy reference at %s", name)
	}
	raw, ok := nodeMap[name]
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrProxyNotFound, name)
	}
	visiting[name] = true
	defer delete(visiting, name)

	mapping := cloneMapping(raw)
	var options []adapter.ProxyOption
	if dialerName, ok := mapping["dialer-proxy"].(string); ok && strings.TrimSpace(dialerName) != "" {
		targetDialer := strings.TrimSpace(dialerName)
		if len(proxies) > 0 {
			_, targetDialer = expandGroupChains(proxies, targetDialer)
		}
		front, err := buildMihomoProxy(targetDialer, nodeMap, proxies, visiting, closers)
		if err != nil {
			return nil, fmt.Errorf("dialer-proxy %s: %w", dialerName, err)
		}
		options = append(options, adapter.WithDialerForAPI(proxydialer.New(front, true)))
	}

	proxy, err := adapter.ParseProxy(mapping, options...)
	if err != nil {
		return nil, err
	}
	*closers = append(*closers, proxy)
	return proxy, nil
}

// LoadProxyMappings 从运行时 YAML 及关联的 proxy-providers 文件加载全部节点定义。
func LoadProxyMappings(configPath string) (map[string]map[string]any, error) {
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return nil, err
	}
	var root struct {
		Proxies        []map[string]any          `yaml:"proxies"`
		ProxyProviders map[string]map[string]any `yaml:"proxy-providers"`
	}
	if err := yaml.Unmarshal(raw, &root); err != nil {
		return nil, err
	}

	result := make(map[string]map[string]any, len(root.Proxies))
	for _, p := range root.Proxies {
		if name, ok := p["name"].(string); ok && name != "" {
			result[name] = p
		}
	}

	baseDir := filepath.Dir(configPath)
	for _, provider := range root.ProxyProviders {
		pPath, ok := provider["path"].(string)
		if !ok || strings.TrimSpace(pPath) == "" {
			continue
		}
		resolved := pPath
		if !filepath.IsAbs(resolved) {
			resolved = filepath.Join(baseDir, resolved)
		}
		pRaw, err := os.ReadFile(resolved)
		if err != nil {
			continue
		}
		var pDoc struct {
			Proxies []map[string]any `yaml:"proxies"`
		}
		if err := yaml.Unmarshal(pRaw, &pDoc); err != nil {
			continue
		}
		for _, p := range pDoc.Proxies {
			if name, ok := p["name"].(string); ok && name != "" {
				if _, exists := result[name]; !exists {
					result[name] = p
				}
			}
		}
	}

	return result, nil
}

func cloneMapping(src map[string]any) map[string]any {
	raw, err := yaml.Marshal(src)
	if err != nil {
		dst := make(map[string]any, len(src))
		for k, v := range src {
			dst[k] = v
		}
		return dst
	}
	var dst map[string]any
	if err := yaml.Unmarshal(raw, &dst); err != nil {
		return src
	}
	return dst
}

// Unused import guard for tls & io & json kept cleanly if needed elsewhere
var _ = io.EOF
var _ = tls.Config{}
var _ = json.Unmarshal

func readProxyGroupOrder(configPath string) []string {
	if strings.TrimSpace(configPath) == "" {
		return nil
	}
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return nil
	}
	var doc struct {
		ProxyGroups []struct {
			Name string `yaml:"name"`
		} `yaml:"proxy-groups"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil
	}
	order := make([]string, 0, len(doc.ProxyGroups))
	for _, g := range doc.ProxyGroups {
		if strings.TrimSpace(g.Name) != "" {
			order = append(order, g.Name)
		}
	}
	return order
}

func readMatchRuleTarget(configPath string) string {
	if strings.TrimSpace(configPath) == "" {
		return ""
	}
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return ""
	}
	var doc struct {
		Rules []string `yaml:"rules"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return ""
	}
	for i := len(doc.Rules) - 1; i >= 0; i-- {
		parts := strings.Split(doc.Rules[i], ",")
		if len(parts) < 2 {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(parts[0]), "MATCH") {
			target := strings.TrimSpace(parts[1])
			upper := strings.ToUpper(target)
			if target == "" || upper == "DIRECT" || strings.HasPrefix(upper, "REJECT") {
				return ""
			}
			return target
		}
	}
	return ""
}

func pickDefaultSelectorGroup(mode string, proxies map[string]clashProxyItem, yamlOrder []string, matchTarget string) (string, bool) {
	if strings.EqualFold(strings.TrimSpace(mode), "direct") {
		return "", true
	}
	if strings.EqualFold(strings.TrimSpace(mode), "global") {
		if g, ok := proxies["GLOBAL"]; ok && g.Now != "" {
			return "GLOBAL", false
		}
	}

	orderIdx := make(map[string]int, len(yamlOrder))
	for i, name := range yamlOrder {
		orderIdx[name] = i
	}

	type candidate struct {
		name       string
		isSelector bool
		order      int
	}
	var cands []candidate
	for name, item := range proxies {
		if name == "GLOBAL" || len(item.All) == 0 || item.Now == "" || !isGroupType(item.Type) {
			continue
		}
		ord, ok := orderIdx[name]
		if !ok {
			ord = 1_000_000
		}
		cands = append(cands, candidate{
			name:       name,
			isSelector: strings.EqualFold(item.Type, "Selector"),
			order:      ord,
		})
	}
	if len(cands) == 0 {
		return "", false
	}
	slices.SortFunc(cands, func(a, b candidate) int {
		if a.isSelector != b.isSelector {
			if a.isSelector {
				return -1
			}
			return 1
		}
		if a.order != b.order {
			return a.order - b.order
		}
		return strings.Compare(a.name, b.name)
	})

	// 1. 优先匹配 MATCH 规则指向的主策略组
	if matchTarget != "" {
		for _, c := range cands {
			if c.name == matchTarget {
				return c.name, false
			}
		}
	}

	// 2. 优先匹配「节点选择 / 節點選擇」
	for _, c := range cands {
		if c.name == "节点选择" || c.name == "節點選擇" {
			return c.name, false
		}
	}
	for _, c := range cands {
		if strings.Contains(c.name, "节点选择") || strings.Contains(c.name, "節點選擇") {
			return c.name, false
		}
	}

	// 2. 常见主选择器命名
	commonNames := map[string]bool{
		"PROXY":  true,
		"PROXIES": true,
		"SELECT": true,
		"选择节点":   true,
		"手动选择":   true,
		"手動選擇":   true,
		"默认代理":   true,
		"默認代理":   true,
		"代理":     true,
	}
	for _, c := range cands {
		if commonNames[strings.ToUpper(c.name)] || commonNames[c.name] {
			return c.name, false
		}
	}

	// 3. 回退到配置顺序中的第一个 Selector（或首个策略组）
	return cands[0].name, false
}

func readMixedPortFromConfig(configPath string) int {
	if strings.TrimSpace(configPath) == "" {
		return 0
	}
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return 0
	}
	var doc struct {
		MixedPort int `yaml:"mixed-port"`
		Port      int `yaml:"port"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return 0
	}
	if doc.MixedPort > 0 {
		return doc.MixedPort
	}
	if doc.Port > 0 {
		return doc.Port
	}
	return 0
}
