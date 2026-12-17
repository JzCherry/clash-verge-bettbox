package icons

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

const (
	siteSubDir    = "icon_cache/sites"
	processSubDir = "icon_cache/processes"

	siteHitTTL     = 60 * 24 * time.Hour
	siteMissTTL    = 3 * 24 * time.Hour
	processHitTTL  = 30 * 24 * time.Hour
	processMissTTL = 24 * time.Hour

	maxIconBytes   = 512 * 1024
	minIconBytes   = 32
	maxMemEntries  = 256
	maxConcurrency = 4
	iconUserAgent  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
)

var telegramPrefixes = func() []netip.Prefix {
	cidrs := []string{
		"91.108.4.0/22",
		"91.108.8.0/22",
		"91.108.12.0/22",
		"91.108.16.0/22",
		"91.108.20.0/22",
		"91.108.56.0/22",
		"95.161.64.0/20",
		"149.154.160.0/20",
		"185.76.151.0/24",
		"2001:b28:f23d::/48",
		"2001:b28:f23f::/48",
		"2001:67c:4e8::/48",
	}
	out := make([]netip.Prefix, 0, len(cidrs))
	for _, c := range cidrs {
		if p, err := netip.ParsePrefix(c); err == nil {
			out = append(out, p)
		}
	}
	return out
}()

type memEntry struct {
	data        []byte
	contentType string
}

// Service 提供域名 favicon 与本地进程可执行文件图标的提取、代理拉取与本地缓存服务。
type Service struct {
	siteDir    string
	processDir string
	proxyMgr   *nodeproxy.Manager
	sem        chan struct{}

	inflightMu sync.Mutex
	inflight   map[string]chan struct{}

	memMu sync.RWMutex
	mem   map[string]memEntry

	siteCandidatesFn func(domain string) []string
}

// NewService 创建图标服务实例。
func NewService(dataDir string, proxyMgr *nodeproxy.Manager) *Service {
	var siteDir, processDir string
	if dataDir != "" {
		siteDir = filepath.Join(dataDir, siteSubDir)
		processDir = filepath.Join(dataDir, processSubDir)
	}
	return &Service{
		siteDir:    siteDir,
		processDir: processDir,
		proxyMgr:   proxyMgr,
		sem:        make(chan struct{}, maxConcurrency),
		inflight:   map[string]chan struct{}{},
		mem:        map[string]memEntry{},
	}
}

func (s *Service) getMem(key string) (memEntry, bool) {
	s.memMu.RLock()
	entry, ok := s.mem[key]
	s.memMu.RUnlock()
	return entry, ok
}

func (s *Service) putMem(key string, data []byte, contentType string) {
	s.memMu.Lock()
	if len(s.mem) >= maxMemEntries {
		for k := range s.mem {
			delete(s.mem, k)
			if len(s.mem) < maxMemEntries-16 {
				break
			}
		}
	}
	s.mem[key] = memEntry{data: data, contentType: contentType}
	s.memMu.Unlock()
}

func (s *Service) acquireSingleflight(key string) (waitCh chan struct{}, leader bool) {
	s.inflightMu.Lock()
	if ch, exists := s.inflight[key]; exists {
		s.inflightMu.Unlock()
		return ch, false
	}
	ch := make(chan struct{})
	s.inflight[key] = ch
	s.inflightMu.Unlock()
	return ch, true
}

func (s *Service) releaseSingleflight(key string, ch chan struct{}) {
	s.inflightMu.Lock()
	delete(s.inflight, key)
	s.inflightMu.Unlock()
	close(ch)
}

// normalizeSiteDomain 规范化域名，支持将 Telegram IP 段映射为 telegram.org；普通 IP 返回 ""。
func normalizeSiteDomain(raw string) string {
	domain := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(raw)), ".")
	if domain == "" {
		return ""
	}
	if addr, err := netip.ParseAddr(domain); err == nil {
		unmapped := addr.Unmap()
		for _, prefix := range telegramPrefixes {
			if prefix.Contains(unmapped) {
				return "telegram.org"
			}
		}
		return ""
	}
	if len(domain) < 3 || len(domain) > 253 || !strings.Contains(domain, ".") || strings.Contains(domain, "..") {
		return ""
	}
	for i := 0; i < len(domain); i++ {
		c := domain[i]
		valid := (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '.'
		if !valid {
			return ""
		}
	}
	return domain
}

// GetSiteIcon 获取指定域名的网站图标（带内存 + 磁盘 + 负缓存）。
func (s *Service) GetSiteIcon(ctx context.Context, rawDomain string) ([]byte, string, bool) {
	domain := normalizeSiteDomain(rawDomain)
	if domain == "" {
		return nil, "", false
	}

	memKey := "site:" + domain
	if entry, ok := s.getMem(memKey); ok {
		if len(entry.data) == 0 {
			return nil, "", false
		}
		return entry.data, entry.contentType, true
	}

	waitCh, leader := s.acquireSingleflight(memKey)
	if !leader {
		select {
		case <-waitCh:
			if entry, ok := s.getMem(memKey); ok && len(entry.data) > 0 {
				return entry.data, entry.contentType, true
			}
			return nil, "", false
		case <-ctx.Done():
			return nil, "", false
		}
	}
	defer s.releaseSingleflight(memKey, waitCh)

	if data, ct, ok := s.readCachedIcon(s.siteDir, domain, siteHitTTL, siteMissTTL); ok {
		s.putMem(memKey, data, ct)
		return data, ct, true
	} else if ct == "MISS" {
		s.putMem(memKey, nil, "")
		return nil, "", false
	}

	data, ct, ext := s.fetchSiteIcon(ctx, domain)
	if len(data) == 0 {
		s.writeMiss(s.siteDir, domain)
		s.putMem(memKey, nil, "")
		return nil, "", false
	}
	s.writeCachedIcon(s.siteDir, domain, ext, data)
	s.putMem(memKey, data, ct)
	return data, ct, true
}

func (s *Service) defaultSiteCandidates(domain string) []string {
	escaped := url.QueryEscape(domain)
	return []string{
		fmt.Sprintf("https://%s/apple-touch-icon.png", domain),
		fmt.Sprintf("https://%s/favicon.ico", domain),
		fmt.Sprintf("https://www.google.com/s2/favicons?domain=%s&sz=64", escaped),
		fmt.Sprintf("https://icons.duckduckgo.com/ip3/%s.ico", url.PathEscape(domain)),
	}
}

func (s *Service) fetchSiteIcon(ctx context.Context, domain string) ([]byte, string, string) {
	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	case <-ctx.Done():
		return nil, "", ""
	}

	client, cleanup := s.buildHTTPClient(ctx)
	defer cleanup()

	candidates := s.defaultSiteCandidates(domain)
	if s.siteCandidatesFn != nil {
		candidates = s.siteCandidatesFn(domain)
	}

	for _, targetURL := range candidates {
		if ctx.Err() != nil {
			return nil, "", ""
		}
		data, ct, ext := downloadIconURL(ctx, client, targetURL)
		if len(data) > 0 {
			return data, ct, ext
		}
	}
	return nil, "", ""
}

func (s *Service) buildHTTPClient(ctx context.Context) (*http.Client, func()) {
	if s.proxyMgr != nil {
		if h, err := s.proxyMgr.ResolveRuleDialer(ctx); err == nil && h != nil {
			tr := &http.Transport{
				DialContext: func(dialCtx context.Context, network, address string) (net.Conn, error) {
					return h.Dial(dialCtx, network, address)
				},
				TLSHandshakeTimeout: 4 * time.Second,
			}
			return &http.Client{Transport: tr}, func() {
				tr.CloseIdleConnections()
				h.Close()
			}
		}
	}
	tr := &http.Transport{TLSHandshakeTimeout: 4 * time.Second}
	return &http.Client{Transport: tr}, tr.CloseIdleConnections
}

func downloadIconURL(ctx context.Context, client *http.Client, targetURL string) ([]byte, string, string) {
	reqCtx, cancel := context.WithTimeout(ctx, 4500*time.Millisecond)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, "", ""
	}
	req.Header.Set("User-Agent", iconUserAgent)
	req.Header.Set("Accept", "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", ""
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, "", ""
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxIconBytes+1))
	if err != nil || len(raw) < minIconBytes || len(raw) > maxIconBytes {
		return nil, "", ""
	}
	ct, ext, ok := detectImageType(raw)
	if !ok {
		return nil, "", ""
	}
	return raw, ct, ext
}

// GetProcessIcon 提取并缓存本地进程可执行文件图标（PNG）。
func (s *Service) GetProcessIcon(ctx context.Context, procPath, procName string) ([]byte, string, bool) {
	resolved := resolveExecutablePath(procPath, procName)
	if resolved == "" {
		return nil, "", false
	}
	info, err := os.Stat(resolved)
	if err != nil || info.IsDir() {
		return nil, "", false
	}

	rawKey := fmt.Sprintf("%s|%d|%d", strings.ToLower(resolved), info.ModTime().Unix(), info.Size())
	sum := sha256.Sum256([]byte(rawKey))
	cacheKey := hex.EncodeToString(sum[:16])
	memKey := "proc:" + cacheKey

	if entry, ok := s.getMem(memKey); ok {
		if len(entry.data) == 0 {
			return nil, "", false
		}
		return entry.data, entry.contentType, true
	}

	waitCh, leader := s.acquireSingleflight(memKey)
	if !leader {
		select {
		case <-waitCh:
			if entry, ok := s.getMem(memKey); ok && len(entry.data) > 0 {
				return entry.data, entry.contentType, true
			}
			return nil, "", false
		case <-ctx.Done():
			return nil, "", false
		}
	}
	defer s.releaseSingleflight(memKey, waitCh)

	if data, ct, ok := s.readCachedIcon(s.processDir, cacheKey, processHitTTL, processMissTTL); ok {
		s.putMem(memKey, data, ct)
		return data, ct, true
	} else if ct == "MISS" {
		s.putMem(memKey, nil, "")
		return nil, "", false
	}

	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	case <-ctx.Done():
		return nil, "", false
	}

	pngBytes, ok := extractProcessIconPNG(resolved)
	if !ok || len(pngBytes) == 0 {
		s.writeMiss(s.processDir, cacheKey)
		s.putMem(memKey, nil, "")
		return nil, "", false
	}

	s.writeCachedIcon(s.processDir, cacheKey, ".png", pngBytes)
	s.putMem(memKey, pngBytes, "image/png")
	return pngBytes, "image/png", true
}

func resolveExecutablePath(procPath, procName string) string {
	procPath = strings.TrimSpace(procPath)
	if procPath != "" {
		if info, err := os.Stat(procPath); err == nil && !info.IsDir() {
			return procPath
		}
	}
	procName = strings.TrimSpace(procName)
	if procName == "" {
		return ""
	}
	if p := lookupExecutableInPATH(procName); p != "" {
		return p
	}
	return resolvePlatformExecutable(procName)
}

// lookupExecutableInPATH 纯 Go 遍历 PATH 查找可执行文件，避免引入 os/exec。
func lookupExecutableInPATH(name string) string {
	if strings.ContainsAny(name, `/\`) {
		if info, err := os.Stat(name); err == nil && !info.IsDir() {
			return name
		}
		return ""
	}
	candidates := []string{name}
	if runtime.GOOS == "windows" && !strings.HasSuffix(strings.ToLower(name), ".exe") {
		candidates = append(candidates, name+".exe")
	}
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if dir == "" {
			continue
		}
		for _, cand := range candidates {
			full := filepath.Join(dir, cand)
			if info, err := os.Stat(full); err == nil && !info.IsDir() {
				return full
			}
		}
	}
	return ""
}

func detectImageType(data []byte) (contentType, ext string, ok bool) {
	if len(data) < 4 {
		return "", "", false
	}
	switch {
	case len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}):
		return "image/png", ".png", true
	case data[0] == 0x00 && data[1] == 0x00 && data[2] == 0x01 && data[3] == 0x00:
		return "image/x-icon", ".ico", true
	case data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		return "image/jpeg", ".jpg", true
	case len(data) >= 6 && (bytes.HasPrefix(data, []byte("GIF87a")) || bytes.HasPrefix(data, []byte("GIF89a"))):
		return "image/gif", ".gif", true
	case len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		return "image/webp", ".webp", true
	}
	trimmed := strings.TrimSpace(string(data[:min(len(data), 512)]))
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "<svg") || (strings.HasPrefix(lower, "<?xml") && strings.Contains(lower, "<svg")) {
		return "image/svg+xml", ".svg", true
	}
	return "", "", false
}

var cachedExtensions = []struct {
	ext string
	ct  string
}{
	{".png", "image/png"},
	{".ico", "image/x-icon"},
	{".jpg", "image/jpeg"},
	{".webp", "image/webp"},
	{".gif", "image/gif"},
	{".svg", "image/svg+xml"},
}

func (s *Service) readCachedIcon(dir, key string, hitTTL, missTTL time.Duration) ([]byte, string, bool) {
	if dir == "" {
		return nil, "", false
	}
	now := time.Now()
	for _, item := range cachedExtensions {
		p := filepath.Join(dir, key+item.ext)
		info, err := os.Stat(p)
		if err != nil {
			continue
		}
		if now.Sub(info.ModTime()) > hitTTL {
			_ = os.Remove(p)
			continue
		}
		data, err := os.ReadFile(p)
		if err == nil && len(data) >= minIconBytes {
			return data, item.ct, true
		}
	}
	missPath := filepath.Join(dir, key+".miss")
	if info, err := os.Stat(missPath); err == nil {
		if now.Sub(info.ModTime()) < missTTL {
			return nil, "MISS", false
		}
		_ = os.Remove(missPath)
	}
	return nil, "", false
}

func (s *Service) writeCachedIcon(dir, key, ext string, data []byte) {
	if dir == "" || ext == "" || len(data) == 0 {
		return
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	target := filepath.Join(dir, key+ext)
	tmp := target + ".tmp"
	if os.WriteFile(tmp, data, 0o600) == nil {
		_ = os.Rename(tmp, target)
	}
	_ = os.Remove(filepath.Join(dir, key+".miss"))
}

func (s *Service) writeMiss(dir, key string) {
	if dir == "" {
		return
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	_ = os.WriteFile(filepath.Join(dir, key+".miss"), nil, 0o600)
}
