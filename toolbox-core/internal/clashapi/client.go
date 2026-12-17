package clashapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type endpointKind int

const (
	kindIPC endpointKind = iota
	kindHTTP
)

type endpoint struct {
	kind endpointKind
	addr string
}

// Client 统一封装 Mihomo External Controller 的 IPC（Named Pipe / Unix Socket）与 HTTP/WS 通信，
// 自动按“IPC 通道优先、TCP HTTP/WS 兜底”顺序探测并记忆可用通道。
type Client struct {
	mu           sync.RWMutex
	httpAPI      string
	secret       string
	ipcPaths     []string
	preferredIdx int
}

// NewClient 创建 Mihomo API 客户端。
func NewClient(httpAPI, secret string, ipcPaths ...string) *Client {
	return &Client{
		httpAPI:  strings.TrimSpace(httpAPI),
		secret:   secret,
		ipcPaths: normalizeIPCPaths(ipcPaths),
	}
}

// UpdateContext 更新 HTTP 地址、密钥与 IPC 路径列表；若任意配置变化则返回 true。
func (c *Client) UpdateContext(httpAPI, secret string, ipcPaths ...string) bool {
	trimmedAPI := strings.TrimSpace(httpAPI)
	normIPC := normalizeIPCPaths(ipcPaths)

	c.mu.Lock()
	defer c.mu.Unlock()

	changed := false
	if trimmedAPI != "" && trimmedAPI != c.httpAPI {
		c.httpAPI = trimmedAPI
		changed = true
	}
	if secret != c.secret {
		c.secret = secret
		changed = true
	}
	if !slices.Equal(normIPC, c.ipcPaths) {
		c.ipcPaths = normIPC
		changed = true
	}
	if changed {
		c.preferredIdx = 0
	}
	return changed
}

// SetIPCPaths 仅更新 IPC 路径列表。
func (c *Client) SetIPCPaths(ipcPaths ...string) bool {
	normIPC := normalizeIPCPaths(ipcPaths)
	c.mu.Lock()
	defer c.mu.Unlock()
	if slices.Equal(normIPC, c.ipcPaths) {
		return false
	}
	c.ipcPaths = normIPC
	c.preferredIdx = 0
	return true
}

// IPCPaths 返回当前配置的 IPC 路径副本。
func (c *Client) IPCPaths() []string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return slices.Clone(c.ipcPaths)
}

func (c *Client) snapshot() ([]endpoint, string, int) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	eps := make([]endpoint, 0, len(c.ipcPaths)+1)
	for _, p := range c.ipcPaths {
		eps = append(eps, endpoint{kind: kindIPC, addr: p})
	}
	if c.httpAPI != "" {
		eps = append(eps, endpoint{kind: kindHTTP, addr: c.httpAPI})
	}
	pref := c.preferredIdx
	if pref < 0 || pref >= len(eps) {
		pref = 0
	}
	return eps, c.secret, pref
}

func (c *Client) markPreferred(idx int) {
	c.mu.Lock()
	c.preferredIdx = idx
	c.mu.Unlock()
}

// GetJSON 向 Mihomo 发起 GET 请求并解码 JSON 响应。
func (c *Client) GetJSON(ctx context.Context, path string, target any) error {
	eps, secret, pref := c.snapshot()
	if len(eps) == 0 {
		return errors.New("no clash controller endpoint configured")
	}

	var lastErr error
	for offset := 0; offset < len(eps); offset++ {
		idx := (pref + offset) % len(eps)
		ep := eps[idx]
		err := c.getJSONFromEndpoint(ctx, ep, secret, path, target)
		if err == nil {
			if idx != pref {
				c.markPreferred(idx)
			}
			return nil
		}
		lastErr = err
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	return lastErr
}

func (c *Client) getJSONFromEndpoint(
	ctx context.Context,
	ep endpoint,
	secret, path string,
	target any,
) error {
	if ep.kind == kindIPC {
		status, err := c.doIPCGet(ctx, ep.addr, path, "", target)
		if err == nil {
			return nil
		}
		if status == http.StatusUnauthorized && secret != "" {
			_, retryErr := c.doIPCGet(ctx, ep.addr, path, secret, target)
			return retryErr
		}
		return err
	}

	fullURL, headers := buildHTTPURL(ep.addr, path, secret)
	if fullURL == "" {
		return errors.New("empty clash_api URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return err
	}
	for k, vals := range headers {
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("clash API %s returned status %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(target)
}

func (c *Client) doIPCGet(
	ctx context.Context,
	ipcPath, reqPath, secret string,
	target any,
) (int, error) {
	tr := &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(dialCtx context.Context, _, _ string) (net.Conn, error) {
			return dialIPC(dialCtx, ipcPath)
		},
	}
	defer tr.CloseIdleConnections()

	normalizedPath := reqPath
	if !strings.HasPrefix(normalizedPath, "/") {
		normalizedPath = "/" + normalizedPath
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost"+normalizedPath, nil)
	if err != nil {
		return 0, err
	}
	if secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	client := &http.Client{
		Transport: tr,
		Timeout:   3 * time.Second,
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode, fmt.Errorf("clash IPC %s returned status %d", reqPath, resp.StatusCode)
	}
	return resp.StatusCode, json.NewDecoder(resp.Body).Decode(target)
}

// DialWS 与 Mihomo 建立 WebSocket 连接（例如 /connections）。
func (c *Client) DialWS(ctx context.Context, path string) (*websocket.Conn, error) {
	eps, secret, pref := c.snapshot()
	if len(eps) == 0 {
		return nil, errors.New("no clash controller endpoint configured")
	}

	var lastErr error
	for offset := 0; offset < len(eps); offset++ {
		idx := (pref + offset) % len(eps)
		ep := eps[idx]
		conn, err := c.dialWSFromEndpoint(ctx, ep, secret, path)
		if err == nil {
			if idx != pref {
				c.markPreferred(idx)
			}
			return conn, nil
		}
		lastErr = err
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, lastErr
}

func (c *Client) dialWSFromEndpoint(
	ctx context.Context,
	ep endpoint,
	secret, path string,
) (*websocket.Conn, error) {
	if ep.kind == kindIPC {
		conn, resp, err := c.dialIPCWS(ctx, ep.addr, path, "")
		if err == nil {
			return conn, nil
		}
		if resp != nil && resp.StatusCode == http.StatusUnauthorized && secret != "" {
			retryConn, _, retryErr := c.dialIPCWS(ctx, ep.addr, path, secret)
			return retryConn, retryErr
		}
		return nil, err
	}

	wsURL, headers := buildWSURL(ep.addr, path, secret)
	if wsURL == "" {
		return nil, errors.New("empty clash_api URL")
	}
	dialer := websocket.Dialer{HandshakeTimeout: 4 * time.Second}
	conn, resp, err := dialer.DialContext(ctx, wsURL, headers)
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	return conn, err
}

func (c *Client) dialIPCWS(
	ctx context.Context,
	ipcPath, reqPath, secret string,
) (*websocket.Conn, *http.Response, error) {
	normalizedPath := reqPath
	if !strings.HasPrefix(normalizedPath, "/") {
		normalizedPath = "/" + normalizedPath
	}
	u := url.URL{
		Scheme: "ws",
		Host:   "localhost",
		Path:   normalizedPath,
	}
	headers := http.Header{}
	if secret != "" {
		q := u.Query()
		q.Set("token", secret)
		u.RawQuery = q.Encode()
		headers.Set("Authorization", "Bearer "+secret)
	}
	dialer := websocket.Dialer{
		HandshakeTimeout: 4 * time.Second,
		NetDialContext: func(dialCtx context.Context, _, _ string) (net.Conn, error) {
			return dialIPC(dialCtx, ipcPath)
		},
	}
	conn, resp, err := dialer.DialContext(ctx, u.String(), headers)
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	return conn, resp, err
}

func normalizeIPCPaths(paths []string) []string {
	out := make([]string, 0, len(paths))
	seen := map[string]bool{}
	for _, p := range paths {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" || seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		out = append(out, trimmed)
	}
	return out
}

func parseBaseURL(rawAPI string) *url.URL {
	trimmed := strings.TrimSpace(rawAPI)
	if trimmed == "" {
		return nil
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "http://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" {
		return nil
	}
	return u
}

func buildHTTPURL(rawAPI, reqPath, secret string) (string, http.Header) {
	parsed := parseBaseURL(rawAPI)
	if parsed == nil {
		return "", nil
	}
	if !strings.HasPrefix(reqPath, "/") {
		reqPath = "/" + reqPath
	}
	parsed.Path = strings.TrimRight(parsed.Path, "/") + reqPath
	headers := http.Header{}
	if secret != "" {
		headers.Set("Authorization", "Bearer "+secret)
	}
	return parsed.String(), headers
}

func buildWSURL(rawAPI, reqPath, secret string) (string, http.Header) {
	parsed := parseBaseURL(rawAPI)
	if parsed == nil {
		return "", nil
	}
	switch strings.ToLower(parsed.Scheme) {
	case "https", "wss":
		parsed.Scheme = "wss"
	default:
		parsed.Scheme = "ws"
	}
	if !strings.HasPrefix(reqPath, "/") {
		reqPath = "/" + reqPath
	}
	parsed.Path = strings.TrimRight(parsed.Path, "/") + reqPath
	if secret != "" {
		q := parsed.Query()
		q.Set("token", secret)
		parsed.RawQuery = q.Encode()
	}
	headers := http.Header{}
	if secret != "" {
		headers.Set("Authorization", "Bearer "+secret)
	}
	return parsed.String(), headers
}
