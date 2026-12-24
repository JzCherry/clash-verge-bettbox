package speedtest

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func TestMathAndLatencyHelpers(t *testing.T) {
	lat, jitter := latencyStats([]float64{10, 20, 15, 25, 20})
	if lat != 20 {
		t.Fatalf("expected median 20, got %v", lat)
	}
	// diffs: |20-10|=10, |15-20|=5, |25-15|=10, |20-25|=5 => avg=7.5
	if math.Abs(jitter-7.5) > 0.001 {
		t.Fatalf("expected jitter 7.5, got %v", jitter)
	}

	samples := []speedSample{
		{at: 0, bytes: 0},
		{at: 500 * time.Millisecond, bytes: 500_000},
		{at: 1000 * time.Millisecond, bytes: 1_500_000},
		{at: 1500 * time.Millisecond, bytes: 2_500_000},
	}
	ws := windowSpeed(samples, time.Second)
	if math.Abs(ws-16_000_000) > 1000 {
		t.Fatalf("expected window speed ~16Mbps, got %v", ws)
	}
	ss := stableSpeed(samples)
	if ss <= 0 {
		t.Fatalf("expected positive stable speed, got %v", ss)
	}

	cc, colo := parseAppleEndpoint("usnyc-edge-01.cdn-apple.com")
	if cc != "US" || colo != "NYC" {
		t.Fatalf("unexpected apple endpoint parse: %s %s", cc, colo)
	}
}

func TestStoreSettingsAndHistory(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)

	def := store.LoadSettings()
	if def.Provider != ProviderApple || def.Protocol != ProtocolH2 || def.Duration != 10 {
		t.Fatalf("unexpected default settings: %+v", def)
	}

	saved, err := store.SaveSettings(Settings{
		Provider:     ProviderCloudflare,
		Protocol:     ProtocolH3,
		Duration:     15,
		MultiThread:  false,
		UseSystemDNS: true,
	})
	if err != nil {
		t.Fatalf("SaveSettings failed: %v", err)
	}
	if saved.Provider != ProviderCloudflare || saved.Protocol != ProtocolH3 || saved.Duration != 15 {
		t.Fatalf("unexpected saved settings: %+v", saved)
	}

	if _, err := store.AppendHistory(Record{Time: 1001, Proxy: "DIRECT", Result: State{Download: 1e8}}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AppendHistory(Record{Time: 1002, Proxy: "HK-01", Result: State{Download: 2e8}}); err != nil {
		t.Fatal(err)
	}
	list := store.ListHistory()
	if len(list) != 2 || list[0].Time != 1002 {
		t.Fatalf("unexpected history list: %+v", list)
	}

	afterDel, err := store.DeleteHistory(1002)
	if err != nil || len(afterDel) != 1 || afterDel[0].Time != 1001 {
		t.Fatalf("DeleteHistory failed: len=%d err=%v", len(afterDel), err)
	}
	if err := store.ClearHistory(); err != nil {
		t.Fatal(err)
	}
	if len(store.ListHistory()) != 0 {
		t.Fatalf("expected empty history after clear")
	}
}

func TestSpeedTestEndToEndWithMockServer(t *testing.T) {
	payload := bytes.Repeat([]byte("A"), 256*1024)
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/apple-config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"test_endpoint": "uslax-edge.example.test",
				"urls": map[string]string{
					"small_https_download_url": srv.URL + "/small",
					"large_https_download_url": srv.URL + "/download",
					"https_upload_url":         srv.URL + "/upload",
				},
			})
		case r.URL.Path == "/trace":
			_, _ = w.Write([]byte("ip=1.2.3.4\ncolo=SJC\n"))
		case r.URL.Path == "/small":
			w.Header().Set("server-timing", "cdn;dur=1.5")
			_, _ = w.Write([]byte("ok"))
		case r.URL.Path == "/download":
			_, _ = w.Write(payload)
		case r.URL.Path == "/upload":
			_, _ = io.Copy(io.Discard, r.Body)
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	// 覆盖全局测试端点以走本地 mock server
	origApple := appleSpeedTestConfigURL
	origLookup := appleLookupHost
	origIPs := speedTestExitIPURLs
	origInfo := speedTestExitInfoURL
	origUpBytes := speedTestUploadBytes
	defer func() {
		appleSpeedTestConfigURL = origApple
		appleLookupHost = origLookup
		speedTestExitIPURLs = origIPs
		speedTestExitInfoURL = origInfo
		speedTestUploadBytes = origUpBytes
	}()

	appleSpeedTestConfigURL = srv.URL + "/apple-config"
	appleLookupHost = ""
	speedTestExitIPURLs = []string{srv.URL + "/trace"}
	speedTestExitInfoURL = ""
	speedTestUploadBytes = 512 * 1024

	dir := t.TempDir()
	mgr := nodeproxy.NewManager("", "", "")
	svc := NewService(dir, mgr)

	// 测试本地 1 秒快速完整测速（关闭丢包检测以保持本地单测确定性且不依赖外网 STUN）
	skipPL := false
	tester := svc.newTester(1, Params{
		Provider:   ProviderApple,
		Proxy:      "DIRECT",
		Duration:   1,
		Protocol:   ProtocolH1,
		Streams:    2,
		PacketLoss: &skipPL,
	})
	var updates []State
	tester.run(context.Background(), func(st State) {
		updates = append(updates, st)
	})
	final := tester.snapshot()
	if final.Error != "" || final.Phase != PhaseDone {
		t.Fatalf("expected successful run, got phase=%s error=%s", final.Phase, final.Error)
	}
	if final.Download <= 0 || final.Upload <= 0 {
		t.Fatalf("expected positive download/upload, got down=%v up=%v", final.Download, final.Upload)
	}
	if final.DownloadPeak < final.Download || final.DownloadPeak <= 0 {
		t.Fatalf("expected download peak >= download (%v), got %v", final.Download, final.DownloadPeak)
	}
	if final.UploadPeak < final.Upload || final.UploadPeak <= 0 {
		t.Fatalf("expected upload peak >= upload (%v), got %v", final.Upload, final.UploadPeak)
	}
	if final.ExitIP != "1.2.3.4" || final.Server == nil || final.Server.Colo != "LAX" {
		t.Fatalf("unexpected server/exit info: exitIP=%s server=%+v", final.ExitIP, final.Server)
	}
	if !strings.EqualFold(final.Outbound.Chains[0], "DIRECT") {
		t.Fatalf("unexpected outbound: %+v", final.Outbound)
	}

	// 测试 Cancel 中止
	st := svc.Start(Params{
		Provider: ProviderApple,
		Proxy:    "DIRECT",
		Duration: 5,
		Protocol: ProtocolH1,
		Streams:  2,
	})
	if !st.Running {
		t.Fatalf("expected running initial state")
	}
	time.Sleep(80 * time.Millisecond)
	if !svc.Cancel() {
		t.Fatalf("expected Cancel to return true")
	}
	time.Sleep(150 * time.Millisecond)
	afterCancel := svc.Status()
	if afterCancel.Running {
		t.Fatalf("expected stopped state after cancel")
	}
}
