package speedtest

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func TestStorePacketLossHistoryAndMonitorSamples(t *testing.T) {
	store := NewStore(t.TempDir())

	_, err := store.AppendPacketLossHistory(PacketLossRecord{
		ID:     "pl-1",
		Time:   1000,
		Device: "Home-PC",
		Proxy:  "HK-01",
		Result: PacketLossState{Sent: 50, Received: 49, Lost: 1, LossRate: 2.0, Mode: PacketLossModeUDP},
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.AppendPacketLossHistory(PacketLossRecord{
		ID:     "pl-2",
		Time:   2000,
		Device: "Office-Laptop",
		Proxy:  "JP-02",
		Result: PacketLossState{Sent: 50, Received: 50, Lost: 0, LossRate: 0, Mode: PacketLossModeUDP},
	})
	if err != nil {
		t.Fatal(err)
	}

	list := store.ListPacketLossHistory()
	if len(list) != 2 || list[0].ID != "pl-2" {
		t.Fatalf("unexpected packet loss history: %+v", list)
	}

	afterDel, err := store.DeletePacketLossHistory("pl-2", 2000)
	if err != nil || len(afterDel) != 1 || afterDel[0].ID != "pl-1" {
		t.Fatalf("DeletePacketLossHistory failed: len=%d err=%v", len(afterDel), err)
	}

	now := time.Now().UnixMilli()
	oldTs := time.Now().Add(-10 * 24 * time.Hour).UnixMilli()
	_, err = store.SaveMonitorSamples([]MonitorSample{
		{ID: "mon-old", Time: oldTs, Device: "Home-PC", Proxy: "HK-01", LossRate: 5},
		{ID: "mon-new", Time: now, Device: "Home-PC", Proxy: "HK-01", LossRate: 1.5, AvgRTT: 45},
	}, 7)
	if err != nil {
		t.Fatal(err)
	}
	samples := store.ListMonitorSamples()
	if len(samples) != 1 || samples[0].ID != "mon-new" {
		t.Fatalf("expected old monitor sample pruned, got %+v", samples)
	}
}

func TestWebDAVTwoWayMergeSync(t *testing.T) {
	var mu sync.Mutex
	var remoteFile []byte
	var mkcolCalled bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "alice" || pass != "secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.Method {
		case "MKCOL":
			mu.Lock()
			mkcolCalled = true
			mu.Unlock()
			w.WriteHeader(http.StatusCreated)
		case http.MethodGet:
			mu.Lock()
			data := append([]byte(nil), remoteFile...)
			mu.Unlock()
			if len(data) == 0 {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(data)
		case http.MethodPut:
			body, _ := io.ReadAll(r.Body)
			mu.Lock()
			remoteFile = body
			mu.Unlock()
			w.WriteHeader(http.StatusCreated)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	defer srv.Close()

	now := time.Now().UnixMilli()
	// 预置远端有一台办公电脑的记录
	initialRemote, _ := json.Marshal(syncPayload{
		Version:   1,
		UpdatedAt: now - 5000,
		SpeedTests: []Record{
			{ID: "st-remote", Time: now - 4000, Device: "Office", Proxy: "SG-01", Result: State{Download: 100e6}},
		},
		PacketLoss: []PacketLossRecord{
			{ID: "pl-remote", Time: now - 3000, Device: "Office", Proxy: "SG-01", Result: PacketLossState{LossRate: 0.5}},
		},
		Monitor: []MonitorSample{
			{ID: "mon-remote", Time: now - 2000, Device: "Office", Proxy: "SG-01", LossRate: 0.5, AvgRTT: 60},
		},
	})
	remoteFile = initialRemote

	svc := NewService(t.TempDir(), nodeproxy.NewManager("", "", ""))
	defer svc.Stop()

	// 本地有家用电脑的记录（以及一条与远端 ID 相同的重复记录）
	_, _ = svc.store.AppendHistory(Record{ID: "st-local", Time: now - 1000, Device: "Home", Proxy: "HK-01", Result: State{Download: 200e6}})
	_, _ = svc.store.AppendHistory(Record{ID: "st-remote", Time: now - 4000, Device: "Office", Proxy: "SG-01", Result: State{Download: 100e6}})
	_, _ = svc.store.AppendPacketLossHistory(PacketLossRecord{ID: "pl-local", Time: now - 1000, Device: "Home", Proxy: "HK-01", Result: PacketLossState{LossRate: 1.0}})
	_, _ = svc.store.AppendMonitorSample(MonitorSample{ID: "mon-local", Time: now - 1000, Device: "Home", Proxy: "HK-01", LossRate: 3.0, AvgRTT: 40, HasDirect: true, DirectLossRate: 0.0}, 7)

	svc.SetWebDAVConfig(WebDAVConfig{
		URL:      srv.URL + "/dav",
		Username: "alice",
		Password: "secret",
	})
	status := svc.SyncStatus()
	if !status.Configured || strings.Contains(status.URLPreview, "secret") {
		t.Fatalf("unexpected sync status: %+v", status)
	}

	res, err := svc.SyncWebDAV(context.Background())
	if err != nil || !res.OK || !res.RemoteFound {
		t.Fatalf("SyncWebDAV failed: res=%+v err=%v", res, err)
	}
	if !mkcolCalled {
		t.Fatalf("expected MKCOL to be called")
	}
	if res.SpeedTestCount != 2 || res.PacketLossCount != 2 || res.MonitorCount != 2 {
		t.Fatalf("expected merged counts 2/2/2, got %d/%d/%d", res.SpeedTestCount, res.PacketLossCount, res.MonitorCount)
	}

	// 验证监控查询与直连汇总
	qAll := svc.QueryMonitorSamples(24, "", "")
	if len(qAll.Samples) != 2 || len(qAll.Devices) != 2 || !qAll.HasDirect {
		t.Fatalf("unexpected monitor query all: %+v", qAll)
	}
	qHome := svc.QueryMonitorSamples(24, "Home", "")
	if len(qHome.Samples) != 1 || qHome.AlertCount != 1 || qHome.PeakLossRate != 3.0 {
		t.Fatalf("unexpected monitor query Home: %+v", qHome)
	}

	// 验证远端已写入合并后数据
	var pushed syncPayload
	if err := json.Unmarshal(remoteFile, &pushed); err != nil {
		t.Fatal(err)
	}
	if len(pushed.SpeedTests) != 2 || len(pushed.PacketLoss) != 2 || len(pushed.Monitor) != 2 {
		t.Fatalf("expected remote updated with merged records, got %+v", pushed)
	}
}

func TestContinuousBucketAggregationAndSettings(t *testing.T) {
	var b continuousBucket
	b.reset("HK-01", PacketLossModeUDP, "stun.cloudflare.com:3478")
	b.sent = 10
	b.received = 9
	b.lost = 1
	b.rtts = []float64{20, 22, 25, 21, 100, 24, 23, 22, 21}

	sample := b.toSample("MyPC")
	if sample.Device != "MyPC" || sample.Mode != MonitorModeContinuous {
		t.Fatalf("unexpected sample meta: %+v", sample)
	}
	if sample.LossRate != 10.0 {
		t.Fatalf("expected 10%% loss rate, got %v", sample.LossRate)
	}
	if sample.P95RTT != 100 || sample.AvgRTT <= 0 || sample.Jitter <= 0 {
		t.Fatalf("unexpected RTT/jitter stats: %+v", sample)
	}

	svc := NewService(t.TempDir(), nodeproxy.NewManager("", "", ""))
	defer svc.Stop()

	cfg, err := svc.UpdateMonitorSettings(MonitorSettings{
		Enabled:         false,
		Mode:            MonitorModeContinuous,
		ContinuousSec:   3,
		IntervalMinutes: 5,
		CompareDirect:   true,
		BurstVerify:     true,
		AlertThreshold:  2.5,
		RetentionDays:   14,
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Mode != MonitorModeContinuous || !cfg.CompareDirect || cfg.RetentionDays != 14 {
		t.Fatalf("unexpected saved monitor settings: %+v", cfg)
	}
}

func TestMultiNodeMonitorSettingsAndDomesticSTUN(t *testing.T) {
	// 1. 测试旧版单节点 Proxy 自动迁移为 Proxies
	legacy := sanitizeMonitorSettings(MonitorSettings{
		Proxy:          "HK-Legacy",
		AlertThreshold: 0.1,
	})
	if len(legacy.Proxies) != 1 || legacy.Proxies[0] != "HK-Legacy" || legacy.Proxy != "HK-Legacy" {
		t.Fatalf("expected legacy Proxy migrated to Proxies, got %+v", legacy)
	}
	if legacy.AlertThreshold != 0.5 {
		t.Fatalf("expected AlertThreshold clamped to 0.5, got %v", legacy.AlertThreshold)
	}

	// 2. 测试多节点去重与上限（12 个）
	raw := make([]string, 0, 16)
	raw = append(raw, "HK-01", " HK-01 ", "", "JP-02")
	for i := 3; i <= 15; i++ {
		raw = append(raw, "N-"+string(rune('A'+i)))
	}
	multi := sanitizeMonitorSettings(MonitorSettings{Proxies: raw, AlertThreshold: 99})
	if len(multi.Proxies) != maxMonitorProxies {
		t.Fatalf("expected capped at %d proxies, got %d (%v)", maxMonitorProxies, len(multi.Proxies), multi.Proxies)
	}
	if multi.Proxy != "" {
		t.Fatalf("expected single Proxy cleared when multiple proxies configured, got %q", multi.Proxy)
	}
	if multi.AlertThreshold != 50 {
		t.Fatalf("expected AlertThreshold clamped to 50, got %v", multi.AlertThreshold)
	}
	targets := effectiveMonitorTargets(multi)
	if len(targets) != maxMonitorProxies || targets[0] != "HK-01" || targets[1] != "JP-02" {
		t.Fatalf("unexpected effectiveMonitorTargets: %v", targets)
	}

	// 3. 测试国内直连 STUN 目标仅保留零限流的 bilibili（排除易限流的 miwifi、无响应的 qq 与海外节点）
	dom, err := resolveSTUNCandidates("domestic", true)
	if err != nil || len(dom) != 1 || dom[0].label != "bilibili" {
		t.Fatalf("resolveSTUNCandidates(domestic) expected only bilibili, got cands=%+v err=%v", dom, err)
	}
	for _, u := range httpLossProbeURLsDirect {
		if strings.Contains(u, "cloudflare") || strings.Contains(u, "gstatic") {
			t.Fatalf("direct HTTP probe URLs must not contain overseas fallback: %s", u)
		}
	}

	// 3b. 测试 HTTPS 端到端探测配置清洗与解析
	httpCfg := sanitizeMonitorSettings(MonitorSettings{
		ProbeProtocol: MonitorProbeHTTP,
		HTTPTarget:    "openai",
	})
	if httpCfg.ProbeProtocol != MonitorProbeHTTP || httpCfg.HTTPTarget != "openai" {
		t.Fatalf("unexpected sanitized http monitor cfg: %+v", httpCfg)
	}
	customCfg := sanitizeMonitorSettings(MonitorSettings{
		ProbeProtocol: MonitorProbeHTTP,
		HTTPTarget:    "https://example.com/health",
	})
	if customCfg.HTTPTarget != "https://example.com/health" {
		t.Fatalf("expected custom HTTP target preserved, got %q", customCfg.HTTPTarget)
	}
	badCfg := sanitizeMonitorSettings(MonitorSettings{
		ProbeProtocol: "weird",
		HTTPTarget:    "ftp://bad",
	})
	if badCfg.ProbeProtocol != MonitorProbeAuto || badCfg.HTTPTarget != "google" {
		t.Fatalf("expected invalid protocol/url fallback to auto/google, got %+v", badCfg)
	}
	if u, m, lbl := resolveHTTPProbeSpec("github", false); m != http.MethodHead || lbl != "github" || !strings.Contains(u, "github.com") {
		t.Fatalf("unexpected github probe spec: %s %s %s", u, m, lbl)
	}
	if u, m, lbl := resolveHTTPProbeSpec("openai", false); m != http.MethodGet || lbl != "openai" || !strings.Contains(u, "openai.com") {
		t.Fatalf("unexpected openai probe spec: %s %s %s", u, m, lbl)
	}

	// 3c. 测试端到端 HTTP 模式对 200/401/500 的丢包率判定（跳过预热请求）
	var hitCount int
	mockSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hitCount++
		switch {
		case hitCount == 1:
			w.WriteHeader(http.StatusOK) // warmup
		case hitCount%5 == 0:
			w.WriteHeader(http.StatusInternalServerError) // 计入失败
		case hitCount%2 == 0:
			w.WriteHeader(http.StatusUnauthorized) // 4xx 仍视为端到端可达
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer mockSrv.Close()
	dialer := &net.Dialer{Timeout: 2 * time.Second}
	handle := &nodeproxy.DialerHandle{
		Direct:     false,
		Chains:     []string{"MOCK"},
		SupportUDP: false,
		Dial:       dialer.DialContext,
		Close:      func() {},
	}
	res := runPacketLossWithHandle(context.Background(), 1, handle, PacketLossParams{
		Proxy:      "MOCK",
		ProbeMode:  PacketLossModeHTTP,
		HTTPURL:    mockSrv.URL,
		Count:      10,
		IntervalMs: 20,
		TimeoutMs:  1000,
	}, nil)
	if res.Mode != PacketLossModeHTTP || res.Fallback || res.Sent != 10 {
		t.Fatalf("unexpected explicit HTTP probe state: %+v", res)
	}
	if res.Lost != 2 || res.LossRate != 20.0 {
		t.Fatalf("expected 2/10 (20%%) lost for two 500 responses, got lost=%d rate=%v", res.Lost, res.LossRate)
	}

	// 4. 测试批量写入与多节点统计查询（含 AvgP95RTT / DirectAvgRTT）
	svc := NewService(t.TempDir(), nodeproxy.NewManager("", "", ""))
	defer svc.Stop()
	now := time.Now().UnixMilli()
	batch := []MonitorSample{
		{ID: "m-1", Time: now, Device: "PC", Proxy: "HK-01", LossRate: 4.0, AvgRTT: 120, P95RTT: 160, HasDirect: true, DirectLossRate: 0.0, DirectAvgRTT: 30, DirectTarget: "stun.miwifi.com:3478", DirectProbeMode: PacketLossModeUDP},
		{ID: "m-2", Time: now, Device: "PC", Proxy: "JP-02", LossRate: 0.0, AvgRTT: 80, P95RTT: 100, HasDirect: true, DirectLossRate: 0.0, DirectAvgRTT: 30, DirectTarget: "stun.miwifi.com:3478", DirectProbeMode: PacketLossModeUDP},
	}
	if _, err := svc.store.AppendMonitorSamples(batch, 7); err != nil {
		t.Fatal(err)
	}
	qAll := svc.QueryMonitorSamples(24, "", "")
	if len(qAll.Samples) != 2 || len(qAll.Proxies) != 2 || qAll.AvgP95RTT != 130 || qAll.DirectAvgRTT != 30 {
		t.Fatalf("unexpected multi-node query result: %+v", qAll)
	}
	qHK := svc.QueryMonitorSamples(24, "", "HK-01")
	if len(qHK.Samples) != 1 || qHK.AvgLossRate != 4.0 || qHK.AvgP95RTT != 160 || qHK.AlertCount != 1 {
		t.Fatalf("unexpected single-node query result: %+v", qHK)
	}
}
