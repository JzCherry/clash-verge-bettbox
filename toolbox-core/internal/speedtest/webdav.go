package speedtest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

const (
	webdavSyncDir      = "clashbox-toolbox"
	webdavSyncFileName = "speedtest-sync-v1.json"
	webdavSyncVersion  = 1
	webdavTimeout      = 25 * time.Second
	autoSyncCooldown   = 30 * time.Second
)

type syncPayload struct {
	Version    int                `json:"version"`
	UpdatedAt  int64              `json:"updated_at"`
	SpeedTests []Record           `json:"speedtests"`
	PacketLoss []PacketLossRecord `json:"packet_loss"`
	Monitor    []MonitorSample    `json:"monitor"`
}

func (s *Service) SetWebDAVConfig(cfg WebDAVConfig) {
	cfg.URL = strings.TrimRight(strings.TrimSpace(cfg.URL), "/")
	cfg.Username = strings.TrimSpace(cfg.Username)
	s.syncMu.Lock()
	s.webdavCfg = cfg
	s.syncMu.Unlock()
}

func (s *Service) webdavConfigSnapshot() WebDAVConfig {
	s.syncMu.Lock()
	defer s.syncMu.Unlock()
	return s.webdavCfg
}

func maskWebDAVURL(rawURL string) string {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return ""
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	u.User = nil
	u.RawQuery = ""
	u.Fragment = ""
	return u.String()
}

func isWebDAVConfigured(cfg WebDAVConfig) bool {
	return cfg.URL != "" && cfg.Username != "" && cfg.Password != ""
}

// SyncStatus 返回 WebDAV 同步配置与状态（绝不含密码明文）。
func (s *Service) SyncStatus() SyncStatus {
	dav := s.webdavConfigSnapshot()
	cfg := s.Settings()
	s.storeMu.Lock()
	meta := s.store.LoadSyncMeta()
	stCount := len(s.store.ListHistory())
	plCount := len(s.store.ListPacketLossHistory())
	monCount := len(s.store.ListMonitorSamples())
	s.storeMu.Unlock()

	s.syncMu.Lock()
	syncing := s.syncing
	s.syncMu.Unlock()

	return SyncStatus{
		Configured:      isWebDAVConfigured(dav),
		URLPreview:      maskWebDAVURL(dav.URL),
		DeviceName:      s.EffectiveDeviceName(),
		Hostname:        s.hostname,
		AutoSync:        cfg.AutoSync,
		Syncing:         syncing,
		LastSyncTime:    meta.LastSyncTime,
		LastSyncError:   meta.LastSyncError,
		SpeedTestCount:  stCount,
		PacketLossCount: plCount,
		MonitorCount:    monCount,
	}
}

func mergeSpeedTestRecords(local, remote []Record) []Record {
	seen := make(map[string]Record, len(local)+len(remote))
	for _, r := range remote {
		k := recordKey(r.ID, r.Device, r.Time, r.Proxy)
		seen[k] = r
	}
	for _, r := range local {
		k := recordKey(r.ID, r.Device, r.Time, r.Proxy)
		seen[k] = r
	}
	out := make([]Record, 0, len(seen))
	for _, r := range seen {
		out = append(out, r)
	}
	slices.SortFunc(out, func(a, b Record) int {
		if a.Time > b.Time {
			return -1
		}
		if a.Time < b.Time {
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})
	if len(out) > maxHistoryCount {
		out = out[:maxHistoryCount]
	}
	return out
}

func mergePacketLossRecords(local, remote []PacketLossRecord) []PacketLossRecord {
	seen := make(map[string]PacketLossRecord, len(local)+len(remote))
	for _, r := range remote {
		k := recordKey(r.ID, r.Device, r.Time, r.Proxy)
		seen[k] = r
	}
	for _, r := range local {
		k := recordKey(r.ID, r.Device, r.Time, r.Proxy)
		seen[k] = r
	}
	out := make([]PacketLossRecord, 0, len(seen))
	for _, r := range seen {
		out = append(out, r)
	}
	slices.SortFunc(out, func(a, b PacketLossRecord) int {
		if a.Time > b.Time {
			return -1
		}
		if a.Time < b.Time {
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})
	if len(out) > maxHistoryCount {
		out = out[:maxHistoryCount]
	}
	return out
}

func mergeMonitorSamples(local, remote []MonitorSample, retentionDays int) []MonitorSample {
	seen := make(map[string]MonitorSample, len(local)+len(remote))
	for _, item := range remote {
		k := recordKey(item.ID, item.Device, item.Time, item.Proxy)
		seen[k] = item
	}
	for _, item := range local {
		k := recordKey(item.ID, item.Device, item.Time, item.Proxy)
		seen[k] = item
	}
	out := make([]MonitorSample, 0, len(seen))
	for _, item := range seen {
		out = append(out, item)
	}
	return pruneMonitorSamples(out, retentionDays)
}

func (s *Service) newWebDAVClient(ctx context.Context) (*http.Client, func()) {
	tr := &http.Transport{
		DisableKeepAlives: true,
	}
	cleanup := func() {
		tr.CloseIdleConnections()
	}
	if s.proxyMgr != nil {
		if h, err := s.proxyMgr.ResolveRuleDialer(ctx); err == nil {
			tr.DialContext = h.Dial
			cleanup = func() {
				tr.CloseIdleConnections()
				h.Close()
			}
		}
	}
	return &http.Client{Transport: tr, Timeout: webdavTimeout}, cleanup
}

// SyncWebDAV 执行一次与 WebDAV 的双向无冲突合并同步。
func (s *Service) SyncWebDAV(ctx context.Context) (SyncResult, error) {
	dav := s.webdavConfigSnapshot()
	if !isWebDAVConfigured(dav) {
		return SyncResult{OK: false, Error: "WebDAV not configured in Clash settings"}, errors.New("WebDAV not configured")
	}

	s.syncMu.Lock()
	if s.syncing {
		s.syncMu.Unlock()
		return SyncResult{OK: false, Error: "sync already in progress"}, errors.New("sync already in progress")
	}
	s.syncing = true
	s.syncMu.Unlock()
	defer func() {
		s.syncMu.Lock()
		s.syncing = false
		s.syncMu.Unlock()
	}()

	saveMeta := func(errMsg string) int64 {
		ts := time.Now().UnixMilli()
		s.storeMu.Lock()
		_ = s.store.SaveSyncMeta(SyncMeta{
			LastSyncTime:  ts,
			LastSyncError: errMsg,
		})
		s.storeMu.Unlock()
		return ts
	}

	syncCtx, cancel := context.WithTimeout(ctx, webdavTimeout)
	defer cancel()
	client, cleanup := s.newWebDAVClient(syncCtx)
	defer cleanup()

	dirURL := dav.URL + "/" + webdavSyncDir
	fileURL := dirURL + "/" + webdavSyncFileName

	// 1. 尝试创建独立同步目录（若已存在或服务端返回 405/301 均视为正常）
	mkReq, err := http.NewRequestWithContext(syncCtx, "MKCOL", dirURL+"/", nil)
	if err == nil {
		mkReq.SetBasicAuth(dav.Username, dav.Password)
		mkReq.Header.Set("User-Agent", "ClashBox-Toolbox")
		if resp, doErr := client.Do(mkReq); doErr == nil {
			_ = resp.Body.Close()
		}
	}

	// 2. GET 远端同步文件
	var remote syncPayload
	remoteFound := false
	getReq, err := http.NewRequestWithContext(syncCtx, http.MethodGet, fileURL, nil)
	if err != nil {
		saveMeta(err.Error())
		return SyncResult{OK: false, Error: err.Error()}, err
	}
	getReq.SetBasicAuth(dav.Username, dav.Password)
	getReq.Header.Set("User-Agent", "ClashBox-Toolbox")
	getResp, err := client.Do(getReq)
	if err != nil {
		saveMeta(err.Error())
		return SyncResult{OK: false, Error: err.Error()}, err
	}
	body, readErr := io.ReadAll(io.LimitReader(getResp.Body, 16<<20))
	_ = getResp.Body.Close()
	if readErr != nil {
		saveMeta(readErr.Error())
		return SyncResult{OK: false, Error: readErr.Error()}, readErr
	}
	switch getResp.StatusCode {
	case http.StatusOK:
		if err := json.Unmarshal(body, &remote); err != nil {
			errMsg := fmt.Sprintf("invalid remote sync JSON: %v", err)
			saveMeta(errMsg)
			return SyncResult{OK: false, Error: errMsg}, err
		}
		remoteFound = true
	case http.StatusNotFound:
		// 首次同步远端尚无文件
	default:
		errMsg := fmt.Sprintf("WebDAV GET failed: HTTP %d", getResp.StatusCode)
		saveMeta(errMsg)
		return SyncResult{OK: false, Error: errMsg}, errors.New(errMsg)
	}

	// 3. 本地读取并双向合并
	s.storeMu.Lock()
	localST := s.store.ListHistory()
	localPL := s.store.ListPacketLossHistory()
	localMon := s.store.ListMonitorSamples()
	monCfg := s.store.LoadMonitorSettings()
	s.storeMu.Unlock()

	mergedST := mergeSpeedTestRecords(localST, remote.SpeedTests)
	mergedPL := mergePacketLossRecords(localPL, remote.PacketLoss)
	mergedMon := mergeMonitorSamples(localMon, remote.Monitor, max(monCfg.RetentionDays, 7))

	s.storeMu.Lock()
	_ = s.store.SaveHistory(mergedST)
	_ = s.store.SavePacketLossHistory(mergedPL)
	_, _ = s.store.SaveMonitorSamples(mergedMon, max(monCfg.RetentionDays, 7))
	s.storeMu.Unlock()

	// 4. PUT 上传合并后数据
	nowMs := time.Now().UnixMilli()
	payload, err := json.Marshal(syncPayload{
		Version:    webdavSyncVersion,
		UpdatedAt:  nowMs,
		SpeedTests: mergedST,
		PacketLoss: mergedPL,
		Monitor:    mergedMon,
	})
	if err != nil {
		saveMeta(err.Error())
		return SyncResult{OK: false, Error: err.Error()}, err
	}

	putReq, err := http.NewRequestWithContext(syncCtx, http.MethodPut, fileURL, bytes.NewReader(payload))
	if err != nil {
		saveMeta(err.Error())
		return SyncResult{OK: false, Error: err.Error()}, err
	}
	putReq.SetBasicAuth(dav.Username, dav.Password)
	putReq.Header.Set("Content-Type", "application/json; charset=utf-8")
	putReq.Header.Set("User-Agent", "ClashBox-Toolbox")
	putResp, err := client.Do(putReq)
	if err != nil {
		saveMeta(err.Error())
		return SyncResult{OK: false, Error: err.Error()}, err
	}
	_ = putResp.Body.Close()
	if putResp.StatusCode < 200 || putResp.StatusCode >= 300 {
		errMsg := fmt.Sprintf("WebDAV PUT failed: HTTP %d", putResp.StatusCode)
		saveMeta(errMsg)
		return SyncResult{OK: false, Error: errMsg}, errors.New(errMsg)
	}

	syncedAt := saveMeta("")
	return SyncResult{
		OK:              true,
		SyncedAt:        syncedAt,
		SpeedTestCount:  len(mergedST),
		PacketLossCount: len(mergedPL),
		MonitorCount:    len(mergedMon),
		RemoteFound:     remoteFound,
	}, nil
}

// TriggerAutoSyncAsync 在开启自动同步且已配置 WebDAV 时异步执行同步（带冷却节流）。
func (s *Service) TriggerAutoSyncAsync() {
	if !s.Settings().AutoSync {
		return
	}
	if !isWebDAVConfigured(s.webdavConfigSnapshot()) {
		return
	}
	s.syncMu.Lock()
	if s.syncing || time.Since(s.lastAutoSyncAt) < autoSyncCooldown {
		s.syncMu.Unlock()
		return
	}
	s.lastAutoSyncAt = time.Now()
	s.syncMu.Unlock()

	go func() {
		_, _ = s.SyncWebDAV(context.Background())
	}()
}
