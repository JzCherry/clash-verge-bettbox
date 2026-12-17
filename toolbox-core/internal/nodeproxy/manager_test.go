package nodeproxy

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLoadProxyMappingsAndProviders(t *testing.T) {
	dir := t.TempDir()
	provDir := filepath.Join(dir, "proxy_providers")
	if err := os.MkdirAll(provDir, 0o755); err != nil {
		t.Fatal(err)
	}

	providerYAML := `proxies:
  - name: Provider-Node-1
    type: http
    server: 127.0.0.1
    port: 8080
`
	if err := os.WriteFile(filepath.Join(provDir, "sub.yaml"), []byte(providerYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	mainYAML := `proxies:
  - name: Direct-HTTP
    type: http
    server: 127.0.0.1
    port: 18080
proxy-providers:
  MySub:
    type: file
    path: proxy_providers/sub.yaml
`
	cfgPath := filepath.Join(dir, "clash-verge.yaml")
	if err := os.WriteFile(cfgPath, []byte(mainYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	mappings, err := LoadProxyMappings(cfgPath)
	if err != nil {
		t.Fatalf("LoadProxyMappings failed: %v", err)
	}
	if _, ok := mappings["Direct-HTTP"]; !ok {
		t.Fatalf("expected Direct-HTTP in mappings")
	}
	if _, ok := mappings["Provider-Node-1"]; !ok {
		t.Fatalf("expected Provider-Node-1 from provider file")
	}
}

func TestExpandGroupChainsAndDirectDialer(t *testing.T) {
	proxies := map[string]clashProxyItem{
		"Proxy": {Name: "Proxy", Type: "Selector", Now: "HK-Auto", All: []string{"HK-Auto", "US-1"}},
		"HK-Auto": {Name: "HK-Auto", Type: "URLTest", Now: "HK-01", All: []string{"HK-01", "HK-02"}},
		"HK-01": {Name: "HK-01", Type: "vless"},
	}

	chains, leaf := expandGroupChains(proxies, "Proxy")
	if leaf != "HK-01" {
		t.Fatalf("expected leaf HK-01, got %s", leaf)
	}
	if len(chains) != 3 || chains[0] != "Proxy" || chains[1] != "HK-Auto" || chains[2] != "HK-01" {
		t.Fatalf("unexpected chains: %+v", chains)
	}

	// 启动一个本地 TCP 回显服务器测试 DIRECT 拨号句柄
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ln.Close() }()
	go func() {
		conn, err := ln.Accept()
		if err == nil {
			_ = conn.Close()
		}
	}()

	mgr := NewManager("", "", "")
	handle, err := mgr.ResolveDialer(context.Background(), "DIRECT")
	if err != nil {
		t.Fatalf("ResolveDialer DIRECT failed: %v", err)
	}
	defer handle.Close()
	if !handle.Direct {
		t.Fatalf("expected Direct=true")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := handle.Dial(ctx, "tcp", ln.Addr().String())
	if err != nil {
		t.Fatalf("dial via DIRECT handle failed: %v", err)
	}
	_ = conn.Close()
}

func TestListOutboundsFromMockClashAPI(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/configs":
			_ = json.NewEncoder(w).Encode(map[string]any{"mixed-port": 7897})
		case "/proxies":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"proxies": map[string]any{
					"Proxy": map[string]any{
						"name": "Proxy",
						"type": "Selector",
						"now":  "HK-01",
						"all":  []string{"HK-01", "DIRECT"},
					},
					"HK-01": map[string]any{
						"name":    "HK-01",
						"type":    "VLESS",
						"udp":     true,
						"history": []map[string]any{{"delay": 48}},
					},
					"DIRECT":      map[string]any{"name": "DIRECT", "type": "Direct"},
					"PASS-RULE":   map[string]any{"name": "PASS-RULE", "type": "Pass"},
					"REJECT":      map[string]any{"name": "REJECT", "type": "Reject"},
					"REJECT-DROP": map[string]any{"name": "REJECT-DROP", "type": "RejectDrop"},
					"COMPATIBLE":  map[string]any{"name": "COMPATIBLE", "type": "Compatible"},
					"DNS":         map[string]any{"name": "DNS", "type": "Dns"},
				},
			})
		}
	}))
	defer srv.Close()

	mgr := NewManager(srv.URL, "", "")
	snap := mgr.ListOutbounds(context.Background())
	if !snap.CoreRunning || snap.MixedPort != 7897 {
		t.Fatalf("unexpected core state: %+v", snap)
	}
	if len(snap.Groups) != 1 || snap.Groups[0].Name != "Proxy" {
		t.Fatalf("unexpected groups: %+v", snap.Groups)
	}
	if len(snap.Nodes) != 2 || snap.Nodes[0].Name != "DIRECT" || snap.Nodes[1].Name != "HK-01" || snap.Nodes[1].Delay != 48 {
		t.Fatalf("unexpected nodes (expected DIRECT + HK-01, pseudo filtered): %+v", snap.Nodes)
	}
	if snap.DefaultGroup != "Proxy" || snap.DefaultNode != "HK-01" {
		t.Fatalf("unexpected default group/node: %s / %s", snap.DefaultGroup, snap.DefaultNode)
	}
}

func TestPickDefaultSelectorGroupAndResolveDefault(t *testing.T) {
	proxies := map[string]clashProxyItem{
		"Proxy":   {Name: "Proxy", Type: "Selector", Now: "HK-01", All: []string{"HK-01"}},
		"🚀 节点选择": {Name: "🚀 节点选择", Type: "Selector", Now: "JP-01", All: []string{"JP-01", "HK-01"}},
		"GLOBAL":  {Name: "GLOBAL", Type: "Selector", Now: "Proxy", All: []string{"Proxy"}},
	}

	g, direct := pickDefaultSelectorGroup("rule", proxies, []string{"Proxy", "🚀 节点选择"}, "")
	if direct || g != "🚀 节点选择" {
		t.Fatalf("expected 🚀 节点选择, got %q direct=%v", g, direct)
	}
	g, direct = pickDefaultSelectorGroup("global", proxies, nil, "")
	if direct || g != "GLOBAL" {
		t.Fatalf("expected GLOBAL in global mode, got %q direct=%v", g, direct)
	}
	g, direct = pickDefaultSelectorGroup("direct", proxies, nil, "")
	if !direct || g != "" {
		t.Fatalf("expected direct in direct mode, got %q direct=%v", g, direct)
	}

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "clash-verge.yaml")
	mainYAML := `proxies:
  - name: JP-01
    type: http
    server: 127.0.0.1
    port: 18081
proxy-groups:
  - name: 🚀 节点选择
    type: select
    proxies:
      - JP-01
`
	if err := os.WriteFile(cfgPath, []byte(mainYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/configs":
			_ = json.NewEncoder(w).Encode(map[string]any{"mixed-port": 7897, "mode": "rule"})
		case "/proxies":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"proxies": map[string]any{
					"🚀 节点选择": map[string]any{
						"name": "🚀 节点选择",
						"type": "Selector",
						"now":  "JP-01",
						"all":  []string{"JP-01"},
					},
					"JP-01": map[string]any{
						"name": "JP-01",
						"type": "HTTP",
					},
				},
			})
		}
	}))
	defer srv.Close()

	mgr := NewManager(srv.URL, "", cfgPath)
	h, err := mgr.ResolveDialer(context.Background(), "")
	if err != nil {
		t.Fatalf("ResolveDialer default failed: %v", err)
	}
	defer h.Close()
	if h.Direct || len(h.Chains) != 2 || h.Chains[0] != "🚀 节点选择" || h.Chains[1] != "JP-01" {
		t.Fatalf("expected chains [🚀 节点选择 JP-01], got %+v (direct=%v)", h.Chains, h.Direct)
	}
}

func TestPickDefaultSelectorGroupByMatchRuleAndTunDetection(t *testing.T) {
	proxies := map[string]clashProxyItem{
		"🎯 反重力 & Gemini": {Name: "🎯 反重力 & Gemini", Type: "Selector", Now: "US-1", All: []string{"US-1"}},
		"🚀 日常主力":         {Name: "🚀 日常主力", Type: "Selector", Now: "HK-1", All: []string{"HK-1"}},
	}
	g, direct := pickDefaultSelectorGroup("rule", proxies, []string{"🎯 反重力 & Gemini", "🚀 日常主力"}, "🚀 日常主力")
	if direct || g != "🚀 日常主力" {
		t.Fatalf("expected MATCH target 🚀 日常主力, got %q direct=%v", g, direct)
	}

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "clash-verge.yaml")
	yamlBody := `rules:
  - DOMAIN-SUFFIX,google.com,🎯 反重力 & Gemini
  - MATCH,🚀 日常主力
`
	if err := os.WriteFile(cfgPath, []byte(yamlBody), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := readMatchRuleTarget(cfgPath); got != "🚀 日常主力" {
		t.Fatalf("expected readMatchRuleTarget=🚀 日常主力, got %q", got)
	}

	for _, tunName := range []string{"Mihomo", "Meta", "wintun", "sing-tun"} {
		if !isTunInterface(net.Interface{Name: tunName}, "") {
			t.Fatalf("expected %q to be detected as TUN", tunName)
		}
	}
	for _, physName := range []string{"WLAN", "Ethernet", "以太网"} {
		if isTunInterface(net.Interface{Name: physName}, "Mihomo") {
			t.Fatalf("did not expect %q to be detected as TUN", physName)
		}
	}

	dnsCfgPath := filepath.Join(dir, "dns-test.yaml")
	dnsYAML := `dns:
  default-nameserver:
    - 127.0.0.1
    - 198.18.0.1
    - 223.5.5.5
    - tls://9.9.9.9
  proxy-server-nameserver:
    - https://1.0.0.1/dns-query
    - https://198.18.0.2/dns-query
`
	if err := os.WriteFile(dnsCfgPath, []byte(dnsYAML), 0o600); err != nil {
		t.Fatal(err)
	}
	servers := collectDirectNameServers(dnsCfgPath)
	if len(servers) == 0 {
		t.Fatalf("expected direct DoH/DoT servers")
	}
	foundCustomDoH := false
	foundCustomDoT := false
	for _, s := range servers {
		if s.Net != "https" && s.Net != "tls" {
			t.Fatalf("unexpected non-DoH/DoT server %+v", s)
		}
		if s.Addr == "https://1.0.0.1:443/dns-query" && s.Net == "https" {
			foundCustomDoH = true
		}
		if s.Addr == "9.9.9.9:853" && s.Net == "tls" {
			foundCustomDoT = true
		}
		if s.Addr == "127.0.0.1:853" || s.Addr == "https://198.18.0.2:443/dns-query" {
			t.Fatalf("unexpected loopback or fakeip DNS server: %+v", s)
		}
	}
	if !foundCustomDoH || !foundCustomDoT {
		t.Fatalf("expected custom DoH/DoT servers in %+v", servers)
	}
}
