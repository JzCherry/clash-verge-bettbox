package clashapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/websocket"
)

func TestClientFallbackFromMissingIPCToHTTPAndWS(t *testing.T) {
	upgrader := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sec-1" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if r.URL.Path == "/configs" {
			_ = json.NewEncoder(w).Encode(map[string]any{"mixed-port": 7890})
			return
		}
		if r.URL.Path == "/connections" {
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer func() { _ = conn.Close() }()
			_ = conn.WriteJSON(map[string]any{"ok": true})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	// 提供一个不存在的 IPC 路径以验证自动回退到 HTTP/WS
	client := NewClient(srv.URL, "sec-1", `\\.\pipe\non-existent-verge-test-pipe`, "")
	var cfg map[string]any
	if err := client.GetJSON(context.Background(), "/configs", &cfg); err != nil {
		t.Fatalf("GetJSON fallback failed: %v", err)
	}
	if int(cfg["mixed-port"].(float64)) != 7890 {
		t.Fatalf("unexpected cfg response: %+v", cfg)
	}

	wsConn, err := client.DialWS(context.Background(), "/connections")
	if err != nil {
		t.Fatalf("DialWS fallback failed: %v", err)
	}
	defer func() { _ = wsConn.Close() }()

	var msg map[string]any
	if err := wsConn.ReadJSON(&msg); err != nil {
		t.Fatalf("ReadJSON failed: %v", err)
	}
	if msg["ok"] != true {
		t.Fatalf("unexpected WS payload: %+v", msg)
	}
}

func TestClientUpdateContextDetectsChanges(t *testing.T) {
	c := NewClient("http://127.0.0.1:9097", "a", "pipe-1", "pipe-1", "")
	if got := c.IPCPaths(); len(got) != 1 || got[0] != "pipe-1" {
		t.Fatalf("expected deduplicated ipc paths, got %+v", got)
	}
	if c.UpdateContext("http://127.0.0.1:9097", "a", "pipe-1") {
		t.Fatalf("expected no change when context identical")
	}
	if !c.UpdateContext("http://127.0.0.1:9097", "a", "pipe-1", "pipe-2") {
		t.Fatalf("expected change when ipc path added")
	}
	if !c.UpdateContext("http://127.0.0.1:9098", "a", "pipe-1", "pipe-2") {
		t.Fatalf("expected change when http api updated")
	}
}
