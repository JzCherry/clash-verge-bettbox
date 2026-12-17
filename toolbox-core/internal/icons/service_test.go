package icons

import (
	"bytes"
	"context"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestNormalizeSiteDomain(t *testing.T) {
	if got := normalizeSiteDomain("  GitHub.COM. "); got != "github.com" {
		t.Fatalf("expected github.com, got %q", got)
	}
	if got := normalizeSiteDomain("91.108.56.100"); got != "telegram.org" {
		t.Fatalf("expected telegram.org for Telegram DC IP, got %q", got)
	}
	if got := normalizeSiteDomain("8.8.8.8"); got != "" {
		t.Fatalf("expected empty for non-Telegram IP, got %q", got)
	}
	if got := normalizeSiteDomain("invalid/path/name"); got != "" {
		t.Fatalf("expected empty for invalid domain, got %q", got)
	}
}

func TestDetectImageType(t *testing.T) {
	pngSig := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00}
	if ct, ext, ok := detectImageType(pngSig); !ok || ct != "image/png" || ext != ".png" {
		t.Fatalf("expected png, got ct=%s ext=%s ok=%v", ct, ext, ok)
	}
	icoSig := []byte{0x00, 0x00, 0x01, 0x00, 0x01, 0x00}
	if ct, ext, ok := detectImageType(icoSig); !ok || ct != "image/x-icon" || ext != ".ico" {
		t.Fatalf("expected ico, got ct=%s ext=%s ok=%v", ct, ext, ok)
	}
	svgSig := []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)
	if ct, ext, ok := detectImageType(svgSig); !ok || ct != "image/svg+xml" || ext != ".svg" {
		t.Fatalf("expected svg, got ct=%s ext=%s ok=%v", ct, ext, ok)
	}
	if _, _, ok := detectImageType([]byte("<html>not an icon</html>")); ok {
		t.Fatalf("expected HTML to be rejected")
	}
}

func TestGetSiteIconFetchAndCache(t *testing.T) {
	validPNG := append([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}, bytes.Repeat([]byte{0x11}, 64)...)
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(validPNG)
	}))
	defer srv.Close()

	svc := NewService(t.TempDir(), nil)
	svc.siteCandidatesFn = func(string) []string {
		return []string{srv.URL + "/favicon.png"}
	}

	data, ct, ok := svc.GetSiteIcon(context.Background(), "example.com")
	if !ok || ct != "image/png" || len(data) != len(validPNG) {
		t.Fatalf("expected fetched png icon, got ok=%v ct=%s len=%d", ok, ct, len(data))
	}
	if hits != 1 {
		t.Fatalf("expected 1 HTTP fetch, got %d", hits)
	}

	// 第二次应命中缓存
	data2, ct2, ok2 := svc.GetSiteIcon(context.Background(), "example.com")
	if !ok2 || ct2 != "image/png" || len(data2) != len(validPNG) || hits != 1 {
		t.Fatalf("expected cached icon without new HTTP fetch, hits=%d", hits)
	}
}

func TestExtractWindowsProcessIcon(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("windows only")
	}
	sysRoot := os.Getenv("SystemRoot")
	if sysRoot == "" {
		t.Skip("SystemRoot not set")
	}
	targetExe := filepath.Join(sysRoot, "explorer.exe")
	if _, err := os.Stat(targetExe); err != nil {
		t.Skipf("skip: %v", err)
	}
	svc := NewService(t.TempDir(), nil)
	data, ct, ok := svc.GetProcessIcon(context.Background(), targetExe, "explorer.exe")
	if !ok || ct != "image/png" || len(data) == 0 {
		t.Fatalf("expected valid PNG icon for explorer.exe, got ok=%v ct=%s len=%d", ok, ct, len(data))
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		t.Fatalf("expected valid PNG header, got err=%v cfg=%+v", err, cfg)
	}
}
