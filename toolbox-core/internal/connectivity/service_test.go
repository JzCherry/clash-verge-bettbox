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
		case "/ok":
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	origNF1, origNF2 := urlNetflixFull, urlNetflixOrig
	origDisney, origYT, origGitHub := urlDisney, urlYouTube, urlGitHub
	defer func() {
		urlNetflixFull, urlNetflixOrig = origNF1, origNF2
		urlDisney, urlYouTube, urlGitHub = origDisney, origYT, origGitHub
	}()

	urlNetflixFull = srv.URL + "/nf-full"
	urlNetflixOrig = srv.URL + "/nf-orig"
	urlDisney = srv.URL + "/disney"
	urlYouTube = srv.URL + "/yt"
	urlGitHub = srv.URL + "/ok"

	svc := NewService(t.TempDir(), nodeproxy.NewManager("", "", ""))
	plats := svc.Platforms()
	if len(plats) != 18 {
		t.Fatalf("expected 18 default platforms (without mytvsuper), got %d", len(plats))
	}
	for _, p := range plats {
		if p.ID == "mytvsuper" {
			t.Fatalf("expected mytvsuper to be removed from default platforms")
		}
	}

	results, err := svc.CheckOnce(context.Background(), SingleRunRequest{
		Proxy:     "DIRECT",
		Platforms: []string{"netflix", "disney", "youtube", "github"},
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

func TestTargetsPersistenceToggleSortAddDeleteAndReset(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/custom-ok":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case "/github-ok":
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	origGitHub := urlGitHub
	urlGitHub = srv.URL + "/github-ok"
	defer func() { urlGitHub = origGitHub }()

	dir := t.TempDir()
	svc := NewService(dir, nodeproxy.NewManager("", "", ""))

	customList := []PlatformMeta{
		{
			ID:       "custom_test_1",
			Name:     "My Custom Site",
			Category: CategoryService,
			Enabled:  true,
			Builtin:  false,
			URL:      srv.URL + "/custom-ok",
		},
		{
			ID:       "github",
			Name:     "GitHub",
			Category: CategoryService,
			Enabled:  true,
			Builtin:  true,
		},
		{
			ID:       "openai",
			Name:     "ChatGPT / OpenAI",
			Category: CategoryAI,
			Enabled:  false,
			Builtin:  true,
		},
	}

	saved, err := svc.SavePlatforms(customList)
	if err != nil {
		t.Fatalf("SavePlatforms failed: %v", err)
	}
	if len(saved) != 3 || saved[0].ID != "custom_test_1" || saved[2].Enabled {
		t.Fatalf("unexpected saved targets: %+v", saved)
	}

	// 验证重启后持久化加载保持顺序与开关状态
	svcReloaded := NewService(dir, nodeproxy.NewManager("", "", ""))
	reloaded := svcReloaded.Platforms()
	if len(reloaded) != 3 || reloaded[0].ID != "custom_test_1" || reloaded[1].ID != "github" || reloaded[2].Enabled {
		t.Fatalf("unexpected reloaded targets: %+v", reloaded)
	}

	// 不传 platforms 时只检测已启用项，且按自定义顺序
	results, err := svcReloaded.CheckOnce(context.Background(), SingleRunRequest{Proxy: "DIRECT"})
	if err != nil {
		t.Fatalf("CheckOnce failed: %v", err)
	}
	if len(results) != 2 {
		t.Fatalf("expected 2 enabled results, got %d: %+v", len(results), results)
	}
	if results[0].PlatformID != "custom_test_1" || results[0].Status != StatusUnlocked {
		t.Fatalf("unexpected custom target result: %+v", results[0])
	}
	if results[1].PlatformID != "github" || results[1].Status != StatusUnlocked {
		t.Fatalf("unexpected github result: %+v", results[1])
	}

	// 一键恢复默认
	reset, err := svcReloaded.ResetPlatforms()
	if err != nil {
		t.Fatalf("ResetPlatforms failed: %v", err)
	}
	if len(reset) != 18 {
		t.Fatalf("expected 18 default platforms after reset, got %d", len(reset))
	}
	for _, p := range reset {
		if !p.Enabled || !p.Builtin || p.ID == "mytvsuper" {
			t.Fatalf("unexpected platform after reset: %+v", p)
		}
	}
}
