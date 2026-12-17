package connectivity

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func TestCatalogAndCheckersWithMockServer(t *testing.T) {
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/nf-full":
			w.Header().Set("Location", "https://www.netflix.com/jp/title/81280792")
			w.WriteHeader(http.StatusFound)
		case "/nf-orig":
			w.WriteHeader(http.StatusNotFound)
		case "/disney":
			w.Header().Set("physical-location", "JP")
			w.WriteHeader(http.StatusOK)
		case "/yt":
			_, _ = w.Write([]byte(`<html>"INNERTUBE_CONTEXT_GL":"JP"</html>`))
		case "/mytv":
			_, _ = w.Write([]byte(`{"supported_country":false,"country_code":"JP"}`))
		case "/ok":
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	origNF1, origNF2 := urlNetflixFull, urlNetflixOrig
	origDisney, origYT, origMyTV, origGitHub := urlDisney, urlYouTube, urlMyTvSuper, urlGitHub
	defer func() {
		urlNetflixFull, urlNetflixOrig = origNF1, origNF2
		urlDisney, urlYouTube, urlMyTvSuper, urlGitHub = origDisney, origYT, origMyTV, origGitHub
	}()

	urlNetflixFull = srv.URL + "/nf-full"
	urlNetflixOrig = srv.URL + "/nf-orig"
	urlDisney = srv.URL + "/disney"
	urlYouTube = srv.URL + "/yt"
	urlMyTvSuper = srv.URL + "/mytv"
	urlGitHub = srv.URL + "/ok"

	svc := NewService(nodeproxy.NewManager("", "", ""))
	if len(svc.Platforms()) < 15 {
		t.Fatalf("expected >= 15 platforms in catalog, got %d", len(svc.Platforms()))
	}

	results, err := svc.CheckOnce(context.Background(), SingleRunRequest{
		Proxy:     "DIRECT",
		Platforms: []string{"netflix", "disney", "youtube", "mytvsuper", "github"},
	})
	if err != nil {
		t.Fatalf("CheckOnce failed: %v", err)
	}
	byID := map[string]PlatformResult{}
	for _, r := range results {
		byID[r.PlatformID] = r
	}

	if byID["netflix"].Status != StatusUnlocked || byID["netflix"].Region != "JP" {
		t.Fatalf("unexpected netflix result: %+v", byID["netflix"])
	}
	if byID["disney"].Status != StatusUnlocked || byID["disney"].Region != "JP" {
		t.Fatalf("unexpected disney result: %+v", byID["disney"])
	}
	if byID["youtube"].Status != StatusUnlocked || byID["youtube"].Region != "JP" {
		t.Fatalf("unexpected youtube result: %+v", byID["youtube"])
	}
	if byID["mytvsuper"].Status != StatusUnsupported || byID["mytvsuper"].Region != "JP" {
		t.Fatalf("unexpected mytvsuper result: %+v", byID["mytvsuper"])
	}
	if byID["github"].Status != StatusUnlocked {
		t.Fatalf("unexpected github result: %+v", byID["github"])
	}

	// 测试批量并发与状态跟踪
	st := svc.StartBatch(BatchRunRequest{
		Proxies:     []string{"DIRECT"},
		Platforms:   []string{"netflix", "github"},
		Concurrency: 2,
	})
	if !st.Running || st.TotalNodes != 1 {
		t.Fatalf("unexpected initial batch state: %+v", st)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		cur := svc.BatchStatus()
		if !cur.Running && cur.CompletedNodes == 1 {
			if cur.Rows[0].Results["netflix"].Status != StatusUnlocked {
				t.Fatalf("unexpected batch netflix status: %+v", cur.Rows[0])
			}
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("batch did not finish in time: %+v", svc.BatchStatus())
}

func TestCheckGeminiSorryRedirectReturnsRestricted(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/sorry/index" {
			http.Redirect(w, r, "/sorry/index?continue=https://gemini.google.com/", http.StatusFound)
			return
		}
		http.Redirect(w, r, "/sorry/index?continue=https://gemini.google.com/", http.StatusFound)
	}))
	defer srv.Close()

	origGemini := urlGemini
	urlGemini = srv.URL + "/"
	defer func() { urlGemini = origGemini }()

	res := checkGemini(context.Background(), srv.Client())
	if res.Status != StatusRestricted || res.Detail != "Google captcha" {
		t.Fatalf("expected restricted Google captcha, got %+v", res)
	}
}
