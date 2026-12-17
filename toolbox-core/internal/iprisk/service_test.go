package iprisk

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func TestParseScamalyticsHTML(t *testing.T) {
	sample := `
	<html>
	  <div class="panel_title high">High Risk</div>
	  <div class="panel_body">Fraud Score: 78. It is a commercial server operated by <b>CloudHost</b>.</div>
	  <script>{"score":"78","risk":"high"}</script>
	  <table>
	    <tr><th class="title">Operator</th></tr>
	    <tr><th>ASN</th><td>13335</td></tr>
	    <tr><th>ISP Name</th><td>Example Cloud ISP</td></tr>
	    <tr><th>Organization Name</th><td>Example Org</td></tr>
	    <tr><th class="title">Datacenter</th></tr>
	    <tr><th>Datacenter</th><td>Yes</td></tr>
	    <tr><th class="title">Proxies</th></tr>
	    <tr><th>Anonymizing VPN</th><td>Yes</td></tr>
	    <tr><th>Tor Exit Node</th><td>No</td></tr>
	    <tr><th>Public Proxy</th><td>Yes</td></tr>
	  </table>
	</html>`

	risk, err := ParseScamalyticsHTML("1.2.3.4", sample)
	if err != nil {
		t.Fatalf("ParseScamalyticsHTML failed: %v", err)
	}
	if risk.Score != 78 || risk.Level != LevelHigh {
		t.Fatalf("expected score=78 high, got %+v", risk)
	}
	if !risk.IsDatacenter || !risk.IsVPN || !risk.IsProxy || risk.IsTor {
		t.Fatalf("unexpected flags: %+v", risk)
	}
	if risk.ASN != "AS13335" || risk.ISP != "Example Cloud ISP" {
		t.Fatalf("unexpected operator fields: %+v", risk)
	}
}

func TestRiskCacheAndForceRefresh(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if n == 1 {
			_, _ = w.Write([]byte(`<div>Fraud Score: 12</div>{"risk":"low"}`))
		} else {
			_, _ = w.Write([]byte(`<div>Fraud Score: 55</div>{"risk":"medium"}`))
		}
	}))
	defer srv.Close()

	origBase := scamalyticsBaseURL
	defer func() { scamalyticsBaseURL = origBase }()
	scamalyticsBaseURL = srv.URL + "/"

	dir := t.TempDir()
	svc := NewService(dir, nodeproxy.NewManager("", "", ""))
	baseNow := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return baseNow }

	r1, err := svc.QueryRisk(context.Background(), "8.8.8.8", "DIRECT", false)
	if err != nil || r1.Score != 12 || r1.Cached {
		t.Fatalf("unexpected first query: %+v err=%v", r1, err)
	}

	// 命中缓存，不应增加 HTTP 请求次数
	r2, err := svc.QueryRisk(context.Background(), "8.8.8.8", "DIRECT", false)
	if err != nil || r2.Score != 12 || !r2.Cached || hits.Load() != 1 {
		t.Fatalf("expected cache hit with hits=1, got %+v hits=%d err=%v", r2, hits.Load(), err)
	}

	// force=true 强制刷新
	r3, err := svc.QueryRisk(context.Background(), "8.8.8.8", "DIRECT", true)
	if err != nil || r3.Score != 55 || r3.Level != LevelMedium || r3.Cached {
		t.Fatalf("expected force refresh score=55, got %+v err=%v", r3, err)
	}

	// 过期超过 24 小时后再次自动刷新
	svc.nowFn = func() time.Time { return baseNow.Add(25 * time.Hour) }
	r4, err := svc.QueryRisk(context.Background(), "8.8.8.8", "DIRECT", false)
	if err != nil || r4.Cached || hits.Load() != 3 {
		t.Fatalf("expected expired cache refresh, got %+v hits=%d err=%v", r4, hits.Load(), err)
	}
}
