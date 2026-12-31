package speedtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

const (
	monitorPeriodicPackets    = 20
	monitorBurstPackets       = 30
	monitorHTTPPackets        = 12
	monitorHTTPBurstPackets   = 12
	monitorDirectPackets      = 15
	monitorDirectBurstPackets = 10
	monitorProbeIntervalMs    = 60
	monitorHTTPIntervalMs     = 200
	monitorDirectIntervalMs   = 130
	monitorProbeTimeoutMs     = 1200
	monitorHTTPTimeoutMs      = 2500
	monitorMinFlushPackets                  = 5
	monitorMaxConcurrency                   = 4
	monitorDirectCacheTTL                   = 20 * time.Second
	monitorContinuousFailReconnectThreshold = 3
	monitorReconnectBaseBackoff             = 5 * time.Second
	monitorReconnectMaxBackoff              = 30 * time.Second
	monitorReconnectCooldownWindow          = 60 * time.Second
	monitorResolveDialerTimeout             = 10 * time.Second
)

type directBaselineResult struct {
	at        time.Time
	lossRate  float64
	avgRTT    float64
	target    string
	probeMode string
	ok        bool
}

func generateRecordID(prefix string) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return prefix + "-" + hex.EncodeToString(b[:])
}

// effectiveMonitorTargets 返回当前生效的监控目标列表（空字符串代表跟随默认策略组）。
func effectiveMonitorTargets(cfg MonitorSettings) []string {
	if len(cfg.Proxies) > 0 {
		out := make([]string, 0, len(cfg.Proxies))
		seen := make(map[string]struct{}, len(cfg.Proxies))
		for _, p := range cfg.Proxies {
			name := strings.TrimSpace(p)
			if name == "" {
				continue
			}
			if _, dup := seen[name]; dup {
				continue
			}
			seen[name] = struct{}{}
			out = append(out, name)
		}
		if len(out) > 0 {
			return out
		}
	}
	if p := strings.TrimSpace(cfg.Proxy); p != "" {
		return []string{p}
	}
	return []string{""}
}

// EffectiveDeviceName 返回当前生效的设备名（优先自定义昵称，回退系统主机名）。
func (s *Service) EffectiveDeviceName() string {
	cfg := s.Settings()
	if name := strings.TrimSpace(cfg.DeviceName); name != "" {
		return name
	}
	if s.hostname != "" {
		return s.hostname
	}
	return "Unknown"
}

// IsSpeedTestRunning 返回大流量带宽测速是否正在运行。
func (s *Service) IsSpeedTestRunning() bool {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.lastState.Running
}

// MonitorSettings 返回持久化的 24 小时丢包监控设置。
func (s *Service) MonitorSettings() MonitorSettings {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.LoadMonitorSettings()
}

// UpdateMonitorSettings 保存监控设置并热重启/停止监控协程。
func (s *Service) UpdateMonitorSettings(cfg MonitorSettings) (MonitorSettings, error) {
	s.storeMu.Lock()
	saved, err := s.store.SaveMonitorSettings(cfg)
	s.storeMu.Unlock()
	if err != nil {
		return saved, err
	}
	s.applyMonitorConfig(saved)
	return saved, nil
}

// MonitorStatus 返回 24 小时丢包监控当前状态。
func (s *Service) MonitorStatus() MonitorStatus {
	s.storeMu.Lock()
	cfg := s.store.LoadMonitorSettings()
	samples := s.store.ListMonitorSamples()
	s.storeMu.Unlock()

	s.monMu.Lock()
	running := s.monRunning
	lastErr := s.monLastErr
	actSent := s.monActiveSent
	actLost := s.monActiveLost
	actProxies := slices.Clone(s.monActiveProxies)
	s.monMu.Unlock()

	var lastSample *MonitorSample
	if len(samples) > 0 {
		cp := samples[len(samples)-1]
		lastSample = &cp
	}
	var actRate float64
	if actSent > 0 {
		actRate = round2(float64(actLost) / float64(actSent) * 100)
	}
	return MonitorStatus{
		Running:              running,
		Settings:             cfg,
		LastSample:           lastSample,
		SampleCount:          len(samples),
		ActiveProxies:        actProxies,
		ActiveBucketSent:     actSent,
		ActiveBucketLost:     actLost,
		ActiveBucketLossRate: actRate,
		LastError:            lastErr,
	}
}

// QueryMonitorSamples 按时间窗口、设备与节点过滤监控样本并返回汇总统计。
func (s *Service) QueryMonitorSamples(hours int, device, proxy string) MonitorQueryResult {
	if hours <= 0 {
		hours = 24
	}
	if hours > 24*90 {
		hours = 24 * 90
	}
	cutoff := time.Now().Add(-time.Duration(hours) * time.Hour).UnixMilli()
	device = strings.TrimSpace(device)
	proxy = strings.TrimSpace(proxy)

	s.storeMu.Lock()
	all := s.store.ListMonitorSamples()
	cfg := s.store.LoadMonitorSettings()
	s.storeMu.Unlock()

	deviceSet := map[string]bool{}
	proxySet := map[string]bool{}
	filtered := make([]MonitorSample, 0, len(all))
	var sumLoss, sumRTT, sumP95RTT, sumDirectLoss, sumDirectRTT float64
	var rttCount, p95Count, directCount, directRTTCount int
	var peakLoss float64
	var peakTime int64
	alertCount := 0

	for _, item := range all {
		if item.Device != "" {
			deviceSet[item.Device] = true
		}
		if item.Proxy != "" && item.Time >= cutoff && (device == "" || item.Device == device) {
			proxySet[item.Proxy] = true
		}
		if item.Time < cutoff {
			continue
		}
		if device != "" && item.Device != device {
			continue
		}
		if proxy != "" && item.Proxy != proxy {
			continue
		}
		filtered = append(filtered, item)
		sumLoss += item.LossRate
		if item.AvgRTT > 0 {
			sumRTT += item.AvgRTT
			rttCount++
		}
		if item.P95RTT > 0 {
			sumP95RTT += item.P95RTT
			p95Count++
		}
		if item.LossRate > peakLoss || len(filtered) == 1 {
			peakLoss = item.LossRate
			peakTime = item.Time
		}
		if item.LossRate > cfg.AlertThreshold {
			alertCount++
		}
		if item.HasDirect {
			sumDirectLoss += item.DirectLossRate
			directCount++
			if item.DirectAvgRTT > 0 {
				sumDirectRTT += item.DirectAvgRTT
				directRTTCount++
			}
		}
	}

	slices.SortFunc(filtered, func(a, b MonitorSample) int {
		if a.Time < b.Time {
			return -1
		}
		if a.Time > b.Time {
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})

	devices := make([]string, 0, len(deviceSet))
	for d := range deviceSet {
		devices = append(devices, d)
	}
	slices.Sort(devices)

	proxies := make([]string, 0, len(proxySet))
	for p := range proxySet {
		proxies = append(proxies, p)
	}
	slices.Sort(proxies)

	res := MonitorQueryResult{
		Samples:    filtered,
		Devices:    devices,
		Proxies:    proxies,
		AlertCount: alertCount,
	}
	if n := len(filtered); n > 0 {
		res.AvgLossRate = round2(sumLoss / float64(n))
		res.PeakLossRate = round2(peakLoss)
		res.PeakTime = peakTime
	}
	if rttCount > 0 {
		res.AvgRTT = round2(sumRTT / float64(rttCount))
	}
	if p95Count > 0 {
		res.AvgP95RTT = round2(sumP95RTT / float64(p95Count))
	}
	if directCount > 0 {
		res.HasDirect = true
		res.DirectAvgLossRate = round2(sumDirectLoss / float64(directCount))
	}
	if directRTTCount > 0 {
		res.DirectAvgRTT = round2(sumDirectRTT / float64(directRTTCount))
	}
	return res
}

// ClearMonitorSamples 清空全部监控样本。
func (s *Service) ClearMonitorSamples() error {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ClearMonitorSamples()
}

// TriggerMonitorProbeNow 立即执行一轮多节点采样并批量写入历史。
func (s *Service) TriggerMonitorProbeNow(ctx context.Context) ([]MonitorSample, error) {
	cfg := s.MonitorSettings()
	samples, err := s.probeMonitorBatch(ctx, cfg)
	if err != nil {
		s.setMonitorError(err.Error())
		return nil, err
	}
	s.setMonitorError("")
	if len(samples) > 0 {
		s.storeMu.Lock()
		_, saveErr := s.store.AppendMonitorSamples(samples, cfg.RetentionDays)
		s.storeMu.Unlock()
		if saveErr != nil {
			return samples, saveErr
		}
	}
	return samples, nil
}

func (s *Service) setMonitorError(msg string) {
	s.monMu.Lock()
	s.monLastErr = msg
	s.monMu.Unlock()
}

func (s *Service) stopMonitor() {
	s.monMu.Lock()
	cancel := s.monCancel
	done := s.monDone
	s.monCancel = nil
	s.monDone = nil
	s.monRunning = false
	s.monActiveProxies = nil
	s.monActiveSent = 0
	s.monActiveLost = 0
	s.monMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
	}
}

func (s *Service) applyMonitorConfig(cfg MonitorSettings) {
	s.stopMonitor()
	if !cfg.Enabled {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	targets := effectiveMonitorTargets(cfg)
	activeLabels := make([]string, 0, len(targets))
	for _, t := range targets {
		if t == "" {
			activeLabels = append(activeLabels, "DEFAULT")
		} else {
			activeLabels = append(activeLabels, t)
		}
	}
	s.monMu.Lock()
	s.monCancel = cancel
	s.monDone = done
	s.monRunning = true
	s.monLastErr = ""
	s.monActiveProxies = activeLabels
	s.monMu.Unlock()

	go func() {
		defer close(done)
		defer func() {
			s.monMu.Lock()
			if s.monDone == done {
				s.monRunning = false
				s.monActiveProxies = nil
				s.monActiveSent = 0
				s.monActiveLost = 0
			}
			s.monMu.Unlock()
		}()
		if cfg.Mode == MonitorModeContinuous {
			s.runContinuousMonitor(ctx, cfg)
		} else {
			s.runPeriodicMonitor(ctx, cfg)
		}
	}()
}

func (s *Service) resolveMonitorProxyLabel(proxy string, handle *nodeproxy.DialerHandle) string {
	if p := strings.TrimSpace(proxy); p != "" {
		return p
	}
	if handle != nil && len(handle.Chains) > 0 {
		return handle.Chains[len(handle.Chains)-1]
	}
	return "DEFAULT"
}

func (s *Service) probeMonitorBatch(ctx context.Context, cfg MonitorSettings) ([]MonitorSample, error) {
	if s.proxyMgr == nil {
		return nil, errSpeedTestBlocked
	}
	targets := effectiveMonitorTargets(cfg)
	cycleTime := time.Now().UnixMilli()

	type probeOut struct {
		sample   MonitorSample
		isDirect bool
		err      error
	}
	results := make([]probeOut, len(targets))
	sem := make(chan struct{}, min(len(targets), monitorMaxConcurrency))
	var wg sync.WaitGroup

	for i, target := range targets {
		wg.Add(1)
		go func(idx int, proxy string) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				results[idx] = probeOut{err: ctx.Err()}
				return
			}
			sample, isDirect, err := s.probeMonitorTarget(ctx, cfg, proxy, cycleTime)
			results[idx] = probeOut{sample: sample, isDirect: isDirect, err: err}
		}(i, target)
	}
	wg.Wait()

	samples := make([]MonitorSample, 0, len(targets))
	needDirect := false
	var firstErr error
	for _, r := range results {
		if r.err != nil {
			if firstErr == nil {
				firstErr = r.err
			}
			continue
		}
		if !r.isDirect {
			needDirect = true
		}
		samples = append(samples, r.sample)
	}

	if len(samples) == 0 {
		if firstErr != nil {
			return nil, firstErr
		}
		return nil, errSpeedTestBlocked
	}

	// 整轮仅执行一次国内直连对照，共享给所有非直连节点样本
	if cfg.CompareDirect && needDirect && ctx.Err() == nil {
		base := s.probeDirectBaseline(ctx)
		if base.ok {
			for i := range samples {
				if !strings.EqualFold(samples[i].Proxy, "DIRECT") {
					samples[i].HasDirect = true
					samples[i].DirectLossRate = base.lossRate
					samples[i].DirectAvgRTT = base.avgRTT
					samples[i].DirectTarget = base.target
					samples[i].DirectProbeMode = base.probeMode
				}
			}
		}
	}

	return samples, nil
}

func (s *Service) probeMonitorTarget(ctx context.Context, cfg MonitorSettings, proxy string, cycleTime int64) (MonitorSample, bool, error) {
	isHTTPMode := cfg.ProbeProtocol == MonitorProbeHTTP
	ctxTimeout := 30 * time.Second
	if isHTTPMode {
		ctxTimeout = 45 * time.Second
	}
	probeCtx, cancel := context.WithTimeout(ctx, ctxTimeout)
	defer cancel()

	handle, err := s.proxyMgr.ResolveDialer(probeCtx, proxy)
	if err != nil {
		return MonitorSample{}, false, err
	}
	defer handle.Close()

	params := PacketLossParams{
		Proxy:      proxy,
		Count:      monitorPeriodicPackets,
		IntervalMs: monitorProbeIntervalMs,
		TimeoutMs:  monitorProbeTimeoutMs,
		Target:     cfg.Target,
	}
	if isHTTPMode {
		params.Count = monitorHTTPPackets
		params.IntervalMs = monitorHTTPIntervalMs
		params.TimeoutMs = monitorHTTPTimeoutMs
		params.ProbeMode = PacketLossModeHTTP
		params.HTTPURL = cfg.HTTPTarget
	}

	st := runPacketLossWithHandle(probeCtx, 0, handle, params, nil)
	if st.Error != "" && st.Sent == 0 {
		return MonitorSample{}, handle.Direct, errSpeedTestBlocked
	}

	totalSent := st.Sent
	totalRx := st.Received
	totalLost := st.Lost
	totalOOO := st.OutOfOrder
	avgRTT := st.AvgRTT
	p95RTT := st.P95RTT
	jitter := st.Jitter
	lossRate := st.LossRate
	burstVerified := false

	// 异常丢包自动补测复核，避免偶发瞬时抖动误报
	if cfg.BurstVerify && st.LossRate > cfg.AlertThreshold && probeCtx.Err() == nil {
		burstParams := params
		burstParams.Count = monitorBurstPackets
		if isHTTPMode {
			burstParams.Count = monitorHTTPBurstPackets
		}
		st2 := runPacketLossWithHandle(probeCtx, 0, handle, burstParams, nil)
		if st2.Sent > 0 {
			burstVerified = true
			totalSent = st.Sent + st2.Sent
			totalRx = st.Received + st2.Received
			totalLost = st.Lost + st2.Lost
			totalOOO = st.OutOfOrder + st2.OutOfOrder
			lossRate = round2(float64(totalLost) / float64(totalSent) * 100)
			if st.Received+st2.Received > 0 {
				avgRTT = round2((st.AvgRTT*float64(st.Received) + st2.AvgRTT*float64(st2.Received)) / float64(st.Received+st2.Received))
			}
			p95RTT = max(st.P95RTT, st2.P95RTT)
			jitter = round2((st.Jitter + st2.Jitter) / 2)
		}
	}

	sample := MonitorSample{
		ID:            generateRecordID("mon"),
		Time:          cycleTime,
		Device:        s.EffectiveDeviceName(),
		Proxy:         s.resolveMonitorProxyLabel(proxy, handle),
		Mode:          MonitorModePeriodic,
		ProbeMode:     st.Mode,
		Target:        st.Target,
		Sent:          totalSent,
		Received:      totalRx,
		Lost:          totalLost,
		OutOfOrder:    totalOOO,
		LossRate:      lossRate,
		AvgRTT:        avgRTT,
		P95RTT:        p95RTT,
		Jitter:        jitter,
		BurstVerified: burstVerified,
	}
	return sample, handle.Direct, nil
}

// probeDirectBaseline 仅使用国内高可用 STUN / HTTP 204 目标测试本机直连稳定性，避免海外回退与限流假丢包。
func (s *Service) probeDirectBaseline(ctx context.Context) directBaselineResult {
	if s.proxyMgr == nil {
		return directBaselineResult{}
	}
	directCtx, cancel := context.WithTimeout(ctx, 18*time.Second)
	defer cancel()
	dh, err := s.proxyMgr.ResolveDialer(directCtx, "DIRECT")
	if err != nil {
		return directBaselineResult{}
	}
	defer dh.Close()

	ds := runPacketLossWithHandle(directCtx, 0, dh, PacketLossParams{
		Proxy:      "DIRECT",
		Count:      monitorDirectPackets,
		IntervalMs: monitorDirectIntervalMs,
		TimeoutMs:  monitorProbeTimeoutMs,
		Target:     "domestic",
	}, nil)
	if ds.Sent == 0 {
		return directBaselineResult{}
	}

	totalSent := ds.Sent
	totalRx := ds.Received
	totalLost := ds.Lost
	avgRTT := ds.AvgRTT
	lossRate := ds.LossRate

	// 国内直连偶发丢包时自动补测 10 包复核，平滑单包限流或瞬时抖动
	if ds.LossRate > 2.0 && directCtx.Err() == nil {
		ds2 := runPacketLossWithHandle(directCtx, 0, dh, PacketLossParams{
			Proxy:      "DIRECT",
			Count:      monitorDirectBurstPackets,
			IntervalMs: monitorDirectIntervalMs,
			TimeoutMs:  monitorProbeTimeoutMs,
			Target:     "domestic",
		}, nil)
		if ds2.Sent > 0 {
			totalSent = ds.Sent + ds2.Sent
			totalRx = ds.Received + ds2.Received
			totalLost = ds.Lost + ds2.Lost
			lossRate = round2(float64(totalLost) / float64(totalSent) * 100)
			if totalRx > 0 {
				avgRTT = round2((ds.AvgRTT*float64(ds.Received) + ds2.AvgRTT*float64(ds2.Received)) / float64(totalRx))
			}
		}
	}

	return directBaselineResult{
		at:        time.Now(),
		lossRate:  lossRate,
		avgRTT:    avgRTT,
		target:    ds.Target,
		probeMode: ds.Mode,
		ok:        true,
	}
}

func (s *Service) probeDirectBaselineCached(ctx context.Context) directBaselineResult {
	s.monDirectMu.Lock()
	if s.monDirectCache.ok && time.Since(s.monDirectCache.at) < monitorDirectCacheTTL {
		cached := s.monDirectCache
		s.monDirectMu.Unlock()
		return cached
	}
	res := s.probeDirectBaseline(ctx)
	if res.ok {
		s.monDirectCache = res
	}
	s.monDirectMu.Unlock()
	return res
}

func (s *Service) runPeriodicMonitor(ctx context.Context, cfg MonitorSettings) {
	runOnce := func() {
		if ctx.Err() != nil {
			return
		}
		if s.IsSpeedTestRunning() {
			// 大流量测速期间避让 15 秒重试一次
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Second):
			}
			if s.IsSpeedTestRunning() || ctx.Err() != nil {
				return
			}
		}
		if _, err := s.TriggerMonitorProbeNow(ctx); err != nil && ctx.Err() == nil {
			s.setMonitorError(err.Error())
		}
	}

	runOnce()

	ticker := time.NewTicker(time.Duration(cfg.IntervalMinutes) * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			runOnce()
		}
	}
}

type continuousBucket struct {
	startedAt time.Time
	sent      int
	received  int
	lost      int
	rtts      []float64
	probeMode string
	target    string
	proxy     string
}

func (b *continuousBucket) reset(proxy, probeMode, target string) {
	b.startedAt = time.Now()
	b.sent = 0
	b.received = 0
	b.lost = 0
	b.rtts = b.rtts[:0]
	b.proxy = proxy
	b.probeMode = probeMode
	b.target = target
}

func (b *continuousBucket) toSample(device string) MonitorSample {
	var lossRate, avgRTT, p95RTT, jitter float64
	if b.sent > 0 {
		lossRate = round2(float64(b.lost) / float64(b.sent) * 100)
	}
	if len(b.rtts) > 0 {
		var sum float64
		for _, v := range b.rtts {
			sum += v
		}
		avgRTT = round2(sum / float64(len(b.rtts)))
		sorted := slices.Clone(b.rtts)
		slices.Sort(sorted)
		idx := len(sorted)*95/100
		if idx >= len(sorted) {
			idx = len(sorted) - 1
		}
		p95RTT = round2(sorted[idx])
		if len(b.rtts) >= 2 {
			var diffSum float64
			for i := 1; i < len(b.rtts); i++ {
				d := b.rtts[i] - b.rtts[i-1]
				if d < 0 {
					d = -d
				}
				diffSum += d
			}
			jitter = round2(diffSum / float64(len(b.rtts)-1))
		}
	}
	return MonitorSample{
		ID:        generateRecordID("mon"),
		Time:      time.Now().UnixMilli(),
		Device:    device,
		Proxy:     b.proxy,
		Mode:      MonitorModeContinuous,
		ProbeMode: b.probeMode,
		Target:    b.target,
		Sent:      b.sent,
		Received:  b.received,
		Lost:      b.lost,
		LossRate:  lossRate,
		AvgRTT:    avgRTT,
		P95RTT:    p95RTT,
		Jitter:    jitter,
	}
}

func (s *Service) flushContinuousBucket(ctx context.Context, cfg MonitorSettings, b *continuousBucket, isDirect bool) {
	if b.sent < monitorMinFlushPackets {
		return
	}
	sample := b.toSample(s.EffectiveDeviceName())
	if cfg.CompareDirect && !isDirect && ctx.Err() == nil {
		base := s.probeDirectBaselineCached(ctx)
		if base.ok {
			sample.HasDirect = true
			sample.DirectLossRate = base.lossRate
			sample.DirectAvgRTT = base.avgRTT
			sample.DirectTarget = base.target
			sample.DirectProbeMode = base.probeMode
		}
	}
	s.storeMu.Lock()
	_, _ = s.store.AppendMonitorSample(sample, cfg.RetentionDays)
	s.storeMu.Unlock()
}

func (s *Service) runContinuousMonitor(ctx context.Context, cfg MonitorSettings) {
	targets := effectiveMonitorTargets(cfg)
	var (
		aggMu     sync.Mutex
		aggCounts = make(map[string][2]int, len(targets))
		wg        sync.WaitGroup
	)
	updateActive := func(key string, sent, lost int) {
		aggMu.Lock()
		aggCounts[key] = [2]int{sent, lost}
		var totalSent, totalLost int
		for _, v := range aggCounts {
			totalSent += v[0]
			totalLost += v[1]
		}
		aggMu.Unlock()
		s.monMu.Lock()
		s.monActiveSent = totalSent
		s.monActiveLost = totalLost
		s.monMu.Unlock()
	}

	for _, t := range targets {
		wg.Add(1)
		go func(proxy string) {
			defer wg.Done()
			s.runContinuousWorker(ctx, cfg, proxy, func(sent, lost int) {
				updateActive(proxy, sent, lost)
			})
		}(t)
	}
	wg.Wait()
}

type continuousProbeResult struct {
	rttMs  float64
	ok     bool
	broken bool
}

type continuousSessionInfo struct {
	proxyLabel          string
	probeMode           string
	target              string
	isDirect            bool
	passiveHTTPFallback bool
}

type continuousWorkerDeps struct {
	stepDur         time.Duration
	bucketDur       time.Duration
	sleepThreshold  time.Duration
	baseBackoff     time.Duration
	maxBackoff      time.Duration
	cooldownWindow  time.Duration
	failThreshold   int
	fallbackLabel   string
	isPaused        func() bool
	setup           func() (continuousSessionInfo, bool)
	probe           func() continuousProbeResult
	cleanup         func()
	onBucketCount   func(sent, lost int)
	onFlush         func(ctx context.Context, b continuousBucket, isDirect bool)
	now             func() time.Time
}

func calcReconnectBackoff(attempt int, base, maxDur time.Duration) time.Duration {
	if attempt <= 0 {
		return 0
	}
	if base <= 0 {
		base = monitorReconnectBaseBackoff
	}
	if maxDur <= 0 {
		maxDur = monitorReconnectMaxBackoff
	}
	d := base
	for i := 1; i < attempt; i++ {
		if d >= maxDur/2 {
			return maxDur
		}
		d *= 2
	}
	if d > maxDur {
		return maxDur
	}
	return d
}

func isFatalPacketErr(ctx context.Context, err error) bool {
	if err == nil || ctx.Err() != nil {
		return false
	}
	if ne, ok := err.(net.Error); ok && ne.Timeout() {
		return false
	}
	return true
}

func runContinuousWorkerLoop(ctx context.Context, deps continuousWorkerDeps) {
	nowFn := deps.now
	if nowFn == nil {
		nowFn = time.Now
	}
	failThreshold := deps.failThreshold
	if failThreshold <= 0 {
		failThreshold = monitorContinuousFailReconnectThreshold
	}
	baseBackoff := deps.baseBackoff
	if baseBackoff <= 0 {
		baseBackoff = monitorReconnectBaseBackoff
	}
	maxBackoff := deps.maxBackoff
	if maxBackoff <= 0 {
		maxBackoff = monitorReconnectMaxBackoff
	}
	cooldownWindow := deps.cooldownWindow
	if cooldownWindow <= 0 {
		cooldownWindow = monitorReconnectCooldownWindow
	}
	sleepThreshold := deps.sleepThreshold
	if sleepThreshold <= 0 {
		sleepThreshold = max(deps.stepDur*4, 15*time.Second)
	}

	var (
		bucket              continuousBucket
		hasSession          bool
		lastKnownProxy      = deps.fallbackLabel
		lastKnownProbeMode  string
		lastKnownTarget     string
		lastKnownDirect     bool
		passiveHTTPFallback bool
		consecutiveFailures int
		reconnectAttempts   int
		nextReconnectAt     time.Time
		lastSetupAt         time.Time
		flushWg             sync.WaitGroup
		flushSem            = make(chan struct{}, 1)
	)

	scheduleFlush := func(bCopy continuousBucket, isDirect bool) {
		if deps.onFlush == nil {
			return
		}
		select {
		case flushSem <- struct{}{}:
			flushWg.Add(1)
			go func() {
				defer flushWg.Done()
				defer func() { <-flushSem }()
				deps.onFlush(ctx, bCopy, isDirect)
			}()
		default:
			// 上一个刷盘仍在执行（例如直连对照超时），避免并发堆积，直接以短超时跳过直连对照或同步落盘
			flushWg.Add(1)
			go func() {
				defer flushWg.Done()
				deps.onFlush(ctx, bCopy, isDirect)
			}()
		}
	}

	cleanupSession := func() {
		if deps.cleanup != nil {
			deps.cleanup()
		}
		hasSession = false
		passiveHTTPFallback = false
	}

	trySetup := func(now time.Time) bool {
		if deps.setup == nil {
			return false
		}
		info, ok := deps.setup()
		if !ok {
			reconnectAttempts++
			nextReconnectAt = now.Add(calcReconnectBackoff(reconnectAttempts, baseBackoff, maxBackoff))
			return false
		}
		hasSession = true
		lastSetupAt = now
		consecutiveFailures = 0
		if info.proxyLabel != "" {
			lastKnownProxy = info.proxyLabel
		}
		if info.probeMode != "" {
			lastKnownProbeMode = info.probeMode
		}
		if info.target != "" {
			lastKnownTarget = info.target
		}
		lastKnownDirect = info.isDirect
		passiveHTTPFallback = info.passiveHTTPFallback
		if bucket.sent == 0 {
			bucket.reset(lastKnownProxy, lastKnownProbeMode, lastKnownTarget)
		} else {
			if bucket.proxy == "" {
				bucket.proxy = lastKnownProxy
			}
			if bucket.probeMode == "" {
				bucket.probeMode = lastKnownProbeMode
			}
			if bucket.target == "" {
				bucket.target = lastKnownTarget
			}
		}
		return true
	}

	bucket.reset(lastKnownProxy, lastKnownProbeMode, lastKnownTarget)

	defer func() {
		cleanupSession()
		bCopy := bucket
		isDirect := lastKnownDirect
		flushWg.Wait()
		if deps.onFlush != nil {
			flushCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			deps.onFlush(flushCtx, bCopy, isDirect)
		}
	}()

	ticker := time.NewTicker(deps.stepDur)
	defer ticker.Stop()

	lastLoopEnd := nowFn()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			// 以“上一轮处理完毕”时刻计算间隔，避免 setup()/刷盘耗时误判为系统休眠
			if now.Sub(lastLoopEnd) > sleepThreshold {
				cleanupSession()
				consecutiveFailures = 0
				reconnectAttempts = 0
				nextReconnectAt = time.Time{}
				lastLoopEnd = nowFn()
				continue
			}
			if deps.isPaused != nil && deps.isPaused() {
				lastLoopEnd = nowFn()
				continue
			}

			var res continuousProbeResult
			if !hasSession {
				if !nextReconnectAt.IsZero() && now.Before(nextReconnectAt) {
					// 退避冷却期内仍如实计入丢包，避免真实断网时出现监控盲区
					res = continuousProbeResult{ok: false}
				} else if trySetup(now) {
					res = deps.probe()
					if res.broken {
						cleanupSession()
						reconnectAttempts++
						nextReconnectAt = nowFn().Add(calcReconnectBackoff(reconnectAttempts, baseBackoff, maxBackoff))
						res.ok = false
					}
				} else {
					res = continuousProbeResult{ok: false}
				}
			} else {
				res = deps.probe()
				if res.broken {
					// 通道已明确断开（EOF/closed/reset）：立即销毁并原地重连重试一次
					cleanupSession()
					if trySetup(nowFn()) {
						res = deps.probe()
						if res.broken {
							cleanupSession()
							reconnectAttempts++
							nextReconnectAt = nowFn().Add(calcReconnectBackoff(reconnectAttempts, baseBackoff, maxBackoff))
							res.ok = false
						}
					} else {
						res = continuousProbeResult{ok: false}
					}
				}
			}

			if res.ok {
				consecutiveFailures = 0
				reconnectAttempts = 0
				nextReconnectAt = time.Time{}
			} else if hasSession && !res.broken {
				consecutiveFailures++
				if consecutiveFailures >= failThreshold {
					// 连续多次静默超时（可能遭遇 NAT 映射失效或半开黑洞）：主动销毁重建
					cleanupSession()
					consecutiveFailures = 0
					if !lastSetupAt.IsZero() && nowFn().Sub(lastSetupAt) < cooldownWindow {
						reconnectAttempts++
						nextReconnectAt = nowFn().Add(calcReconnectBackoff(reconnectAttempts, baseBackoff, maxBackoff))
					} else {
						nextReconnectAt = time.Time{}
					}
				}
			}

			bucket.sent++
			if res.ok {
				bucket.received++
				bucket.rtts = append(bucket.rtts, res.rttMs)
			} else {
				bucket.lost++
			}

			actSent, actLost := bucket.sent, bucket.lost
			var flushCopy continuousBucket
			var flushDirect bool
			shouldFlush := now.Sub(bucket.startedAt) >= deps.bucketDur
			if shouldFlush {
				flushCopy = bucket
				flushDirect = lastKnownDirect
				bucket.reset(lastKnownProxy, lastKnownProbeMode, lastKnownTarget)
				actSent, actLost = 0, 0
				// 若此前被动降级为 HTTP，在桶结束时重置会话以便下个桶重新预检 UDP STUN
				if passiveHTTPFallback {
					cleanupSession()
					nextReconnectAt = time.Time{}
				}
			}

			if deps.onBucketCount != nil {
				deps.onBucketCount(actSent, actLost)
			}
			if shouldFlush {
				scheduleFlush(flushCopy, flushDirect)
			}
			lastLoopEnd = nowFn()
		}
	}
}

func (s *Service) runContinuousWorker(ctx context.Context, cfg MonitorSettings, proxy string, onBucketCount func(sent, lost int)) {
	var (
		seq      uint32
		handle   *nodeproxy.DialerHandle
		pc       net.PacketConn
		remote   net.Addr
		httpURL  string
		httpMeth string
		httpCli  *http.Client
		udpMode  bool
		probeStr string
		target   string
		nonce    = randomNonce()
	)

	cleanup := func() {
		if pc != nil {
			_ = pc.Close()
			pc = nil
		}
		if httpCli != nil {
			httpCli.CloseIdleConnections()
			httpCli = nil
		}
		if handle != nil {
			handle.Close()
			handle = nil
		}
		udpMode = false
	}

	setup := func() (continuousSessionInfo, bool) {
		cleanup()
		if s.proxyMgr == nil {
			return continuousSessionInfo{}, false
		}
		resolveCtx, cancelResolve := context.WithTimeout(ctx, monitorResolveDialerTimeout)
		h, err := s.proxyMgr.ResolveDialer(resolveCtx, proxy)
		cancelResolve()
		if err != nil {
			s.setMonitorError(err.Error())
			return continuousSessionInfo{}, false
		}
		handle = h
		s.setMonitorError("")
		proxyLabel := s.resolveMonitorProxyLabel(proxy, h)

		// 若显式选择 HTTPS 端到端探测模式，直接复用连接访问指定国外网站
		if cfg.ProbeProtocol == MonitorProbeHTTP {
			udpMode = false
			probeStr = PacketLossModeHTTP
			u, m, _ := resolveHTTPProbeSpec(cfg.HTTPTarget, h.Direct)
			httpURL = u
			httpMeth = m
			target = u
			tr := &http.Transport{
				DialContext:         h.Dial,
				DisableKeepAlives:   false,
				MaxIdleConnsPerHost: 2,
				IdleConnTimeout:     60 * time.Second,
			}
			httpCli = &http.Client{
				Transport: tr,
				CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
					return http.ErrUseLastResponse
				},
			}
			return continuousSessionInfo{
				proxyLabel:          proxyLabel,
				probeMode:           probeStr,
				target:              target,
				isDirect:            h.Direct,
				passiveHTTPFallback: false,
			}, true
		}

		// preflightSTUN / ListenUDP 必须使用 worker 长生命周期 ctx，避免流被短超时 context 提前关闭
		if h.SupportUDP && h.ListenUDP != nil {
			if cands, err := resolveSTUNCandidates(cfg.Target, h.Direct); err == nil {
				if cand, conn, addr, _, ok := preflightSTUN(ctx, h, cands); ok {
					pc = conn
					remote = addr
					udpMode = true
					probeStr = PacketLossModeUDP
					target = cand.addr
					nonce = randomNonce()
					return continuousSessionInfo{
						proxyLabel:          proxyLabel,
						probeMode:           probeStr,
						target:              target,
						isDirect:            h.Direct,
						passiveHTTPFallback: false,
					}, true
				}
			}
		}

		// 降级为 HTTP 单包探活
		udpMode = false
		probeStr = PacketLossModeHTTP
		urls := httpLossProbeURLsProxy
		if h.Direct {
			urls = httpLossProbeURLsDirect
		}
		httpURL = urls[0]
		httpMeth = http.MethodGet
		target = httpURL
		tr := &http.Transport{
			DialContext:       h.Dial,
			DisableKeepAlives: true,
		}
		httpCli = &http.Client{Transport: tr}
		return continuousSessionInfo{
			proxyLabel:          proxyLabel,
			probeMode:           probeStr,
			target:              target,
			isDirect:            h.Direct,
			passiveHTTPFallback: h.SupportUDP && h.ListenUDP != nil,
		}, true
	}

	probeSingle := func() continuousProbeResult {
		seq++
		timeoutMs := monitorProbeTimeoutMs
		if cfg.ProbeProtocol == MonitorProbeHTTP {
			timeoutMs = monitorHTTPTimeoutMs
		}
		timeout := time.Duration(timeoutMs) * time.Millisecond
		if udpMode {
			if pc == nil || remote == nil {
				return continuousProbeResult{broken: true}
			}
			pkt := buildSTUNBindingRequest(nonce, seq)
			start := time.Now()
			if _, err := pc.WriteTo(pkt[:], remote); err != nil {
				return continuousProbeResult{broken: isFatalPacketErr(ctx, err)}
			}
			deadline := start.Add(timeout)
			buf := make([]byte, 1500)
			for time.Now().Before(deadline) {
				if ctx.Err() != nil {
					return continuousProbeResult{}
				}
				_ = pc.SetReadDeadline(deadline)
				n, _, err := pc.ReadFrom(buf)
				if err != nil {
					return continuousProbeResult{broken: isFatalPacketErr(ctx, err)}
				}
				if gotSeq, _, valid := parseSTUNBindingResponse(buf[:n], nonce); valid && gotSeq == seq {
					return continuousProbeResult{
						rttMs: round2(float64(time.Since(start).Microseconds()) / 1000.0),
						ok:    true,
					}
				}
			}
			return continuousProbeResult{}
		}
		if httpCli == nil || httpURL == "" {
			return continuousProbeResult{broken: true}
		}
		method := httpMeth
		if method == "" {
			method = http.MethodGet
		}
		reqCtx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		start := time.Now()
		req, err := http.NewRequestWithContext(reqCtx, method, httpURL, nil)
		if err != nil {
			return continuousProbeResult{}
		}
		req.Header.Set("User-Agent", "ClashBox-Monitor/1.0")
		resp, err := httpCli.Do(req)
		if err != nil {
			lower := strings.ToLower(err.Error())
			if strings.Contains(lower, "eof") || strings.Contains(lower, "closed") || strings.Contains(lower, "reset") || strings.Contains(lower, "broken pipe") {
				httpCli.CloseIdleConnections()
			}
			return continuousProbeResult{}
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
		_ = resp.Body.Close()
		if resp.StatusCode >= 200 && (resp.StatusCode < 400 || (cfg.ProbeProtocol == MonitorProbeHTTP && resp.StatusCode < 500)) {
			return continuousProbeResult{
				rttMs: round2(float64(time.Since(start).Microseconds()) / 1000.0),
				ok:    true,
			}
		}
		return continuousProbeResult{}
	}

	stepDur := time.Duration(cfg.ContinuousSec) * time.Second
	runContinuousWorkerLoop(ctx, continuousWorkerDeps{
		stepDur:        stepDur,
		bucketDur:      time.Duration(cfg.BucketMinutes) * time.Minute,
		sleepThreshold: max(stepDur*4, 15*time.Second),
		baseBackoff:    monitorReconnectBaseBackoff,
		maxBackoff:     monitorReconnectMaxBackoff,
		cooldownWindow: monitorReconnectCooldownWindow,
		failThreshold:  monitorContinuousFailReconnectThreshold,
		fallbackLabel:  s.resolveMonitorProxyLabel(proxy, nil),
		isPaused:       s.IsSpeedTestRunning,
		setup:          setup,
		probe:          probeSingle,
		cleanup:        cleanup,
		onBucketCount:  onBucketCount,
		onFlush: func(flushCtx context.Context, b continuousBucket, isDirect bool) {
			s.flushContinuousBucket(flushCtx, cfg, &b, isDirect)
		},
	})
}
