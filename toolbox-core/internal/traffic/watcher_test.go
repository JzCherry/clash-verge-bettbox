package traffic

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestWatcherWebSocketEndToEnd(t *testing.T) {
	upgrader := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-secret" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = conn.Close() }()

		frames := []ConnectionsMessage{
			{
				Connections: []ConnectionSnapshot{
					{
						ID:          "ws-1",
						Upload:      512,
						Download:    2048,
						Chains:      []string{"SG-Node", "Proxy"},
						Rule:        "MATCH",
						RulePayload: "",
						Metadata: ConnectionMetadata{
							Host:        "sub.example.com",
							Process:     "chrome.exe",
							ProcessPath: `C:\Program Files\Google\Chrome\Application\chrome.exe`,
						},
					},
				},
			},
			{
				Connections: []ConnectionSnapshot{
					{
						ID:          "ws-1",
						Upload:      1024,
						Download:    4096,
						Chains:      []string{"SG-Node", "Proxy"},
						Rule:        "MATCH",
						RulePayload: "",
						Metadata: ConnectionMetadata{
							Host:        "sub.example.com",
							Process:     "chrome.exe",
							ProcessPath: `C:\Program Files\Google\Chrome\Application\chrome.exe`,
						},
					},
				},
			},
		}
		for _, frame := range frames {
			raw, _ := json.Marshal(frame)
			if err := conn.WriteMessage(websocket.TextMessage, raw); err != nil {
				return
			}
			time.Sleep(30 * time.Millisecond)
		}
		time.Sleep(200 * time.Millisecond)
	}))
	defer srv.Close()

	dir := t.TempDir()
	c := NewCollector(dir, "WSProfile")
	w := NewWatcher(c, srv.URL, "test-secret")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w.Start(ctx)

	deadline := time.Now().Add(2 * time.Second)
	today := time.Now().Format(dayLayout)
	var res StatsResult
	for time.Now().Before(deadline) {
		res = c.Query(Query{Start: today, End: today})
		if res.Up == 1024 && res.Down == 4096 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	w.Stop()
	c.Stop()

	if res.Up != 1024 || res.Down != 4096 {
		t.Fatalf("expected WS aggregated 1024/4096, got %d/%d (status=%+v)", res.Up, res.Down, c.Status())
	}
	if len(res.Hosts) != 1 || res.Hosts[0].Name != "example.com" {
		t.Fatalf("expected host example.com, got %+v", res.Hosts)
	}
	if len(res.Processes) != 1 || res.Processes[0].Name != "chrome.exe" {
		t.Fatalf("expected process chrome.exe, got %+v", res.Processes)
	}
	if len(res.Nodes) != 1 || res.Nodes[0].Name != "SG-Node" {
		t.Fatalf("expected node SG-Node, got %+v", res.Nodes)
	}
	if len(res.Profiles) != 1 || res.Profiles[0].Name != "WSProfile" {
		t.Fatalf("expected profile WSProfile, got %+v", res.Profiles)
	}

	gzPath := filepath.Join(dir, statsSubDir, today+dayFileExt)
	info, err := os.Stat(gzPath)
	if err != nil || info.Size() == 0 || !strings.HasSuffix(gzPath, ".json.gz") {
		t.Fatalf("expected persisted .json.gz file at %s, err=%v", gzPath, err)
	}
}
