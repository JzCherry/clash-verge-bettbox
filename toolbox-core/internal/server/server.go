package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"verge-toolbox/internal/connectivity"
	"verge-toolbox/internal/icons"
	"verge-toolbox/internal/iprisk"
	"verge-toolbox/internal/nodeproxy"
	"verge-toolbox/internal/speedtest"
	"verge-toolbox/internal/traffic"
)

// RuntimeContext 保存 Verge 主进程同步过来的运行时上下文信息。
type RuntimeContext struct {
	Profile          string `json:"profile"`
	ClashAPI         string `json:"clash_api"`
	ClashSecret      string `json:"clash_secret,omitempty"`
	ClashServiceIPC  string `json:"clash_service_ipc,omitempty"`
	ClashSidecarIPC  string `json:"clash_sidecar_ipc,omitempty"`
	ConfigPath       string `json:"config_path"`
	WebDAVURL        string `json:"webdav_url,omitempty"`
	WebDAVUsername   string `json:"webdav_username,omitempty"`
	WebDAVPassword   string `json:"webdav_password,omitempty"`
	WebDAVConfigured bool   `json:"webdav_configured,omitempty"`
	UpdatedAt        string `json:"updated_at"`
}

// Config 保存 Sidecar HTTP 服务初始化配置。
type Config struct {
	Version        string
	Token          string
	DataDir        string
	StartedAt      time.Time
	Initial        RuntimeContext
	Traffic        *traffic.Collector
	TrafficWatcher *traffic.Watcher
	ProxyMgr       *nodeproxy.Manager
	SpeedTest      *speedtest.Service
	IPRisk         *iprisk.Service
	Connectivity   *connectivity.Service
	Icons          *icons.Service
	OnFlush        func()
}

// Server 封装本地 HTTP/SSE 服务与线程安全上下文。
type Server struct {
	cfg     Config
	mu      sync.RWMutex
	ctx     RuntimeContext
	handler http.Handler
}

// New 创建并初始化 Sidecar HTTP 服务。
func New(cfg Config) *Server {
	if cfg.Initial.UpdatedAt == "" {
		cfg.Initial.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	s := &Server{
		cfg: cfg,
		ctx: cfg.Initial,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", s.handleHealth)
	mux.HandleFunc("/api/context", s.handleContext)

	// 流量统计接口
	mux.HandleFunc("/api/traffic/stats", s.handleTrafficStats)
	mux.HandleFunc("/api/traffic/settings", s.handleTrafficSettings)
	mux.HandleFunc("/api/traffic/clear", s.handleTrafficClear)
	mux.HandleFunc("/api/traffic/flush", s.handleTrafficFlush)

	// 出站节点与网络测速接口
	mux.HandleFunc("/api/proxies", s.handleProxies)
	mux.HandleFunc("/api/speedtest/start", s.handleSpeedTestStart)
	mux.HandleFunc("/api/speedtest/stream", s.handleSpeedTestStream)
	mux.HandleFunc("/api/speedtest/status", s.handleSpeedTestStatus)
	mux.HandleFunc("/api/speedtest/cancel", s.handleSpeedTestCancel)
	mux.HandleFunc("/api/speedtest/probe", s.handleSpeedTestProbe)
	mux.HandleFunc("/api/speedtest/servers", s.handleSpeedTestServers)
	mux.HandleFunc("/api/speedtest/history", s.handleSpeedTestHistory)
	mux.HandleFunc("/api/speedtest/history/clear", s.handleSpeedTestHistoryClear)
	mux.HandleFunc("/api/speedtest/settings", s.handleSpeedTestSettings)
	mux.HandleFunc("/api/speedtest/packetloss/start", s.handleSpeedTestPacketLossStart)
	mux.HandleFunc("/api/speedtest/packetloss/stream", s.handleSpeedTestPacketLossStream)
	mux.HandleFunc("/api/speedtest/packetloss/status", s.handleSpeedTestPacketLossStatus)
	mux.HandleFunc("/api/speedtest/packetloss/cancel", s.handleSpeedTestPacketLossCancel)
	mux.HandleFunc("/api/speedtest/packetloss/history", s.handleSpeedTestPacketLossHistory)
	mux.HandleFunc("/api/speedtest/packetloss/history/clear", s.handleSpeedTestPacketLossHistoryClear)
	mux.HandleFunc("/api/speedtest/monitor/settings", s.handleSpeedTestMonitorSettings)
	mux.HandleFunc("/api/speedtest/monitor/status", s.handleSpeedTestMonitorStatus)
	mux.HandleFunc("/api/speedtest/monitor/samples", s.handleSpeedTestMonitorSamples)
	mux.HandleFunc("/api/speedtest/monitor/probe-now", s.handleSpeedTestMonitorProbeNow)
	mux.HandleFunc("/api/speedtest/monitor/clear", s.handleSpeedTestMonitorClear)
	mux.HandleFunc("/api/speedtest/sync/status", s.handleSpeedTestSyncStatus)
	mux.HandleFunc("/api/speedtest/sync/now", s.handleSpeedTestSyncNow)

	// IP 信息与风险检测接口
	mux.HandleFunc("/api/ip/info", s.handleIPInfo)
	mux.HandleFunc("/api/ip/risk", s.handleIPRisk)

	// 连通性测试接口（单节点 + 批量多节点）
	mux.HandleFunc("/api/connectivity/platforms", s.handleConnectivityPlatforms)
	mux.HandleFunc("/api/connectivity/platforms/reset", s.handleConnectivityPlatformsReset)
	mux.HandleFunc("/api/connectivity/check", s.handleConnectivityCheck)
	mux.HandleFunc("/api/connectivity/single/start", s.handleConnectivitySingleStart)
	mux.HandleFunc("/api/connectivity/single/stream", s.handleConnectivitySingleStream)
	mux.HandleFunc("/api/connectivity/single/status", s.handleConnectivitySingleStatus)
	mux.HandleFunc("/api/connectivity/single/cancel", s.handleConnectivitySingleCancel)
	mux.HandleFunc("/api/connectivity/batch/start", s.handleConnectivityBatchStart)
	mux.HandleFunc("/api/connectivity/batch/stream", s.handleConnectivityBatchStream)
	mux.HandleFunc("/api/connectivity/batch/status", s.handleConnectivityBatchStatus)
	mux.HandleFunc("/api/connectivity/batch/cancel", s.handleConnectivityBatchCancel)

	// 域名与进程图标接口
	mux.HandleFunc("/api/icons/site", s.handleIconSite)
	mux.HandleFunc("/api/icons/process", s.handleIconProcess)

	s.handler = s.withCORS(s.withAuth(mux))
	return s
}

// Handler 返回带鉴权与 CORS 中间件的 HTTP 处理器。
func (s *Server) Handler() http.Handler {
	return s.handler
}

// ContextSnapshot 返回当前运行时上下文的只读副本（脱敏 Secret 与 WebDAV 凭证）。
func (s *Server) ContextSnapshot() RuntimeContext {
	s.mu.RLock()
	defer s.mu.RUnlock()
	snap := s.ctx
	if snap.ClashSecret != "" {
		snap.ClashSecret = "***"
	}
	snap.WebDAVConfigured = snap.WebDAVURL != "" && snap.WebDAVUsername != "" && snap.WebDAVPassword != ""
	snap.WebDAVPassword = ""
	if snap.WebDAVPassword != "" {
		snap.WebDAVPassword = "***"
	}
	return snap
}

func (s *Server) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if isAllowedOrigin(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
		} else if origin == "" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		}
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Toolbox-Token, Authorization")
		w.Header().Set("Access-Control-Max-Age", "3600")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isAllowedOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	allowedPrefixes := []string{
		"http://localhost:",
		"https://localhost:",
		"http://127.0.0.1:",
		"http://tauri.localhost",
		"https://tauri.localhost",
		"tauri://localhost",
	}
	for _, prefix := range allowedPrefixes {
		if origin == prefix || strings.HasPrefix(origin, prefix) {
			return true
		}
	}
	return false
}

func (s *Server) withAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.Token != "" {
			token := r.Header.Get("X-Toolbox-Token")
			if token == "" {
				token = r.URL.Query().Get("token")
			}
			if token != s.cfg.Token {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"ok":    false,
					"error": "unauthorized: invalid or missing toolbox token",
				})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	ctx := s.ContextSnapshot()
	wsConnected := false
	if s.cfg.Traffic != nil {
		wsConnected = s.cfg.Traffic.Status().WsConnected
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                   true,
		"version":              s.cfg.Version,
		"data_dir":             s.cfg.DataDir,
		"started_at":           s.cfg.StartedAt.UTC().Format(time.RFC3339),
		"uptime_sec":           int64(time.Since(s.cfg.StartedAt).Seconds()),
		"context":              ctx,
		"traffic_ws_connected": wsConnected,
		"modules": map[string]string{
			"traffic_stats": "ready",
			"speedtest":     "ready",
			"connectivity":  "ready",
			"ip_detection":  "ready",
		},
	})
}

func (s *Server) handleContext(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "context": s.ContextSnapshot()})
	case http.MethodPost:
		var req struct {
			Profile         *string `json:"profile"`
			ClashAPI        *string `json:"clash_api"`
			ClashSecret     *string `json:"clash_secret"`
			ClashServiceIPC *string `json:"clash_service_ipc"`
			ClashSidecarIPC *string `json:"clash_sidecar_ipc"`
			ConfigPath      *string `json:"config_path"`
			WebDAVURL       *string `json:"webdav_url"`
			WebDAVUsername  *string `json:"webdav_username"`
			WebDAVPassword  *string `json:"webdav_password"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		s.mu.Lock()
		if req.Profile != nil {
			s.ctx.Profile = *req.Profile
		}
		if req.ClashAPI != nil {
			s.ctx.ClashAPI = *req.ClashAPI
		}
		if req.ClashSecret != nil {
			s.ctx.ClashSecret = *req.ClashSecret
		}
		if req.ClashServiceIPC != nil {
			s.ctx.ClashServiceIPC = *req.ClashServiceIPC
		}
		if req.ClashSidecarIPC != nil {
			s.ctx.ClashSidecarIPC = *req.ClashSidecarIPC
		}
		if req.ConfigPath != nil {
			s.ctx.ConfigPath = *req.ConfigPath
		}
		if req.WebDAVURL != nil {
			s.ctx.WebDAVURL = *req.WebDAVURL
		}
		if req.WebDAVUsername != nil {
			s.ctx.WebDAVUsername = *req.WebDAVUsername
		}
		if req.WebDAVPassword != nil {
			s.ctx.WebDAVPassword = *req.WebDAVPassword
		}
		s.ctx.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		nextAPI := s.ctx.ClashAPI
		nextSecret := s.ctx.ClashSecret
		nextProfile := s.ctx.Profile
		nextConfigPath := s.ctx.ConfigPath
		nextServiceIPC := s.ctx.ClashServiceIPC
		nextSidecarIPC := s.ctx.ClashSidecarIPC
		nextWebDAV := speedtest.WebDAVConfig{
			URL:      s.ctx.WebDAVURL,
			Username: s.ctx.WebDAVUsername,
			Password: s.ctx.WebDAVPassword,
		}
		s.mu.Unlock()

		if s.cfg.TrafficWatcher != nil {
			s.cfg.TrafficWatcher.UpdateContextWithIPC(nextAPI, nextSecret, nextProfile, nextServiceIPC, nextSidecarIPC)
		} else if s.cfg.Traffic != nil {
			s.cfg.Traffic.SetProfile(nextProfile)
		}
		if s.cfg.ProxyMgr != nil {
			s.cfg.ProxyMgr.UpdateContextWithIPC(nextAPI, nextSecret, nextConfigPath, nextServiceIPC, nextSidecarIPC)
		}
		if s.cfg.SpeedTest != nil && (req.WebDAVURL != nil || req.WebDAVUsername != nil || req.WebDAVPassword != nil) {
			s.cfg.SpeedTest.SetWebDAVConfig(nextWebDAV)
		}

		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "context": s.ContextSnapshot()})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleTrafficStats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Traffic == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "traffic collector not initialized"})
		return
	}
	q := r.URL.Query()
	top, _ := strconv.Atoi(q.Get("top"))
	today := time.Now().Format("2006-01-02")
	start := q.Get("start")
	end := q.Get("end")
	if start == "" {
		start = today
	}
	if end == "" {
		end = start
	}
	res := s.cfg.Traffic.Query(traffic.Query{
		Start: start,
		End:   end,
		Top:   top,
		Host:  strings.TrimSpace(q.Get("host")),
	})
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleTrafficSettings(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Traffic == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "traffic collector not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"settings": s.cfg.Traffic.Settings(),
			"storage":  s.cfg.Traffic.Status(),
		})
	case http.MethodPost:
		var next traffic.Settings
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&next); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		updated, err := s.cfg.Traffic.UpdateSettings(next)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"settings": updated,
			"storage":  s.cfg.Traffic.Status(),
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleTrafficClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Traffic != nil {
		s.cfg.Traffic.Clear()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"storage": s.cfg.Traffic.Status(),
	})
}

func (s *Server) handleTrafficFlush(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Traffic != nil {
		s.cfg.Traffic.Flush()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"storage": s.cfg.Traffic.Status(),
	})
}

func (s *Server) handleProxies(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.ProxyMgr == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "proxy manager not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.ProxyMgr.ListOutbounds(r.Context()))
}

func (s *Server) handleSpeedTestStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	var params speedtest.Params
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&params); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	st := s.cfg.SpeedTest.Start(params)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"run_id": st.RunID,
		"state":  st,
	})
}

func (s *Server) handleSpeedTestStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	ch, unsub := s.cfg.SpeedTest.Subscribe()
	defer unsub()
	serveSSE(w, r, ch)
}

func (s *Server) handleSpeedTestStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.SpeedTest.Status())
}

func (s *Server) handleSpeedTestCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	cancelled := s.cfg.SpeedTest.Cancel()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": cancelled})
}

func (s *Server) handleSpeedTestProbe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	var params speedtest.Params
	if r.Body != nil {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&params)
	}
	st := s.cfg.SpeedTest.Probe(r.Context(), params)
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleSpeedTestServers(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	q := r.URL.Query()
	servers, err := s.cfg.SpeedTest.Servers(r.Context(), q.Get("proxy"), q.Get("search"))
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      false,
			"servers": []speedtest.SpeedtestNetServer{},
			"error":   err.Error(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"servers": servers,
	})
}

func (s *Server) handleSpeedTestHistory(w http.ResponseWriter, r *http.Request) {
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"records": s.cfg.SpeedTest.History(),
		})
	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		ts, _ := strconv.ParseInt(r.URL.Query().Get("time"), 10, 64)
		if id == "" && ts <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid id or time parameter"})
			return
		}
		records, err := s.cfg.SpeedTest.DeleteHistoryByID(id, ts)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "records": records})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleSpeedTestHistoryClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	if err := s.cfg.SpeedTest.ClearHistory(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "records": []speedtest.Record{}})
}

func (s *Server) handleSpeedTestSettings(w http.ResponseWriter, r *http.Request) {
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"settings": s.cfg.SpeedTest.Settings()})
	case http.MethodPost:
		var cfg speedtest.Settings
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&cfg); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		saved, err := s.cfg.SpeedTest.UpdateSettings(cfg)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"settings": saved})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleSpeedTestPacketLossStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	var params speedtest.PacketLossParams
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&params); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	st := s.cfg.SpeedTest.StartPacketLoss(params)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"run_id": st.RunID,
		"state":  st,
	})
}

func (s *Server) handleSpeedTestPacketLossStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	ch, unsub := s.cfg.SpeedTest.SubscribePacketLoss()
	defer unsub()
	serveSSE(w, r, ch)
}

func (s *Server) handleSpeedTestPacketLossStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.SpeedTest.PacketLossStatus())
}

func (s *Server) handleSpeedTestPacketLossCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	cancelled := s.cfg.SpeedTest.CancelPacketLoss()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": cancelled})
}

func (s *Server) handleSpeedTestPacketLossHistory(w http.ResponseWriter, r *http.Request) {
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"records": s.cfg.SpeedTest.PacketLossHistory(),
		})
	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		ts, _ := strconv.ParseInt(r.URL.Query().Get("time"), 10, 64)
		if id == "" && ts <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid id or time parameter"})
			return
		}
		records, err := s.cfg.SpeedTest.DeletePacketLossHistory(id, ts)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "records": records})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleSpeedTestPacketLossHistoryClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	if err := s.cfg.SpeedTest.ClearPacketLossHistory(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "records": []speedtest.PacketLossRecord{}})
}

func (s *Server) handleSpeedTestMonitorSettings(w http.ResponseWriter, r *http.Request) {
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"settings": s.cfg.SpeedTest.MonitorSettings()})
	case http.MethodPost:
		var cfg speedtest.MonitorSettings
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&cfg); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		saved, err := s.cfg.SpeedTest.UpdateMonitorSettings(cfg)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"settings": saved})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleSpeedTestMonitorStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.SpeedTest.MonitorStatus())
}

func (s *Server) handleSpeedTestMonitorSamples(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	q := r.URL.Query()
	hours, _ := strconv.Atoi(q.Get("hours"))
	res := s.cfg.SpeedTest.QueryMonitorSamples(hours, q.Get("device"), q.Get("proxy"))
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSpeedTestMonitorProbeNow(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	samples, err := s.cfg.SpeedTest.TriggerMonitorProbeNow(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	var first *speedtest.MonitorSample
	if len(samples) > 0 {
		cp := samples[0]
		first = &cp
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "sample": first, "samples": samples})
}

func (s *Server) handleSpeedTestMonitorClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	if err := s.cfg.SpeedTest.ClearMonitorSamples(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleSpeedTestSyncStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.SpeedTest.SyncStatus())
}

func (s *Server) handleSpeedTestSyncNow(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.SpeedTest == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "speedtest service not initialized"})
		return
	}
	res, err := s.cfg.SpeedTest.SyncWebDAV(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, res)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleIPInfo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.IPRisk == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "iprisk service not initialized"})
		return
	}
	q := r.URL.Query()
	withRisk := q.Get("risk") != "0"
	force := q.Get("force") == "1" || strings.EqualFold(q.Get("force"), "true")
	res := s.cfg.IPRisk.Detect(r.Context(), q.Get("proxy"), withRisk, force)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleIPRisk(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.IPRisk == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "iprisk service not initialized"})
		return
	}
	q := r.URL.Query()
	ip := strings.TrimSpace(q.Get("ip"))
	force := q.Get("force") == "1" || strings.EqualFold(q.Get("force"), "true")
	risk, err := s.cfg.IPRisk.QueryRisk(r.Context(), ip, q.Get("proxy"), force)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "risk": risk})
}

func (s *Server) handleConnectivityPlatforms(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        true,
			"platforms": s.cfg.Connectivity.Platforms(),
		})
	case http.MethodPut, http.MethodPost:
		var req connectivity.SavePlatformsRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		saved, err := s.cfg.Connectivity.SavePlatforms(req.Platforms)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        true,
			"platforms": saved,
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
	}
}

func (s *Server) handleConnectivityPlatformsReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	reset, err := s.cfg.Connectivity.ResetPlatforms()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"platforms": reset,
	})
}

func (s *Server) handleConnectivityCheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	var req connectivity.SingleRunRequest
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	results, err := s.cfg.Connectivity.CheckOnce(r.Context(), req)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "results": []connectivity.PlatformResult{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "results": results})
}

func (s *Server) handleConnectivitySingleStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	var req connectivity.SingleRunRequest
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	st := s.cfg.Connectivity.StartSingle(req)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": st})
}

func (s *Server) handleConnectivitySingleStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	ch, unsub := s.cfg.Connectivity.SubscribeSingle()
	defer unsub()
	serveSSE(w, r, ch)
}

func (s *Server) handleConnectivitySingleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.Connectivity.SingleStatus())
}

func (s *Server) handleConnectivitySingleCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": s.cfg.Connectivity.CancelSingle()})
}

func (s *Server) handleConnectivityBatchStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	var req connectivity.BatchRunRequest
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
			return
		}
	}
	st := s.cfg.Connectivity.StartBatch(req)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": st})
}

func (s *Server) handleConnectivityBatchStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	ch, unsub := s.cfg.Connectivity.SubscribeBatch()
	defer unsub()
	serveSSE(w, r, ch)
}

func (s *Server) handleConnectivityBatchStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, s.cfg.Connectivity.BatchStatus())
}

func (s *Server) handleConnectivityBatchCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Connectivity == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "connectivity service not initialized"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "cancelled": s.cfg.Connectivity.CancelBatch()})
}

func serveSSE[T any](w http.ResponseWriter, r *http.Request, ch <-chan T) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "streaming unsupported"})
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ctx := r.Context()
	keepAlive := time.NewTicker(15 * time.Second)
	defer keepAlive.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case msg, open := <-ch:
			if !open {
				return
			}
			raw, err := json.Marshal(msg)
			if err != nil {
				continue
			}
			if _, err := fmt.Fprintf(w, "data: %s\n\n", raw); err != nil {
				return
			}
			flusher.Flush()
		case <-keepAlive.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *Server) handleIconSite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Icons == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	data, ct, ok := s.cfg.Icons.GetSiteIcon(r.Context(), r.URL.Query().Get("domain"))
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleIconProcess(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	if s.cfg.Icons == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	q := r.URL.Query()
	data, ct, ok := s.cfg.Icons.GetProcessIcon(r.Context(), q.Get("path"), q.Get("name"))
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
