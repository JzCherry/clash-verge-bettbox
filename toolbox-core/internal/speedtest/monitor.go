package speedtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

const (
	monitorPeriodicPackets = 20
	monitorBurstPackets    = 30
	monitorDirectPackets   = 15
	monitorProbeIntervalMs = 60
	monitorProbeTimeoutMs  = 1200
	monitorMinFlushPackets = 5
)

func generateRecordID(prefix string) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return prefix + "-" + hex.EncodeToString(b[:])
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
	var sumLoss, sumRTT, sumDirectLoss float64
	var directCount int
	var peakLoss float64
	var peakTime int64
	alertCount := 0

	for _, item := range all {
		if item.Device != "" {
			deviceSet[item.Device] = true
		}
		if item.Proxy != "" {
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
		sumRTT += item.AvgRTT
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
		res.AvgRTT = round2(sumRTT / float64(n))
		res.PeakLossRate = round2(peakLoss)
		res.PeakTime = peakTime
	}
	if directCount > 0 {
		res.HasDirect = true
		res.DirectAvgLossRate = round2(sumDirectLoss / float64(directCount))
	}
	return res
}

// ClearMonitorSamples 清空全部监控样本。
func (s *Service) ClearMonitorSamples() error {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ClearMonitorSamples()
}

// TriggerMonitorProbeNow 立即执行一次定时模式采样并写入历史。
func (s *Service) TriggerMonitorProbeNow(ctx context.Context) (*MonitorSample, error) {
	cfg := s.MonitorSettings()
	sample, err := s.probeMonitorOnce(ctx, cfg)
	if err != nil {
		s.setMonitorError(err.Error())
		return nil, err
	}
	s.setMonitorError("")
	s.storeMu.Lock()
	_, saveErr := s.store.AppendMonitorSample(sample, cfg.RetentionDays)
	s.storeMu.Unlock()
	if saveErr != nil {
		return &sample, saveErr
	}
	return &sample, nil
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
	s.monMu.Lock()
	s.monCancel = cancel
	s.monDone = done
	s.monRunning = true
	s.monLastErr = ""
	s.monMu.Unlock()

	go func() {
		defer close(done)
		defer func() {
			s.monMu.Lock()
			if s.monDone == done {
				s.monRunning = false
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

func (s *Service) probeMonitorOnce(ctx context.Context, cfg MonitorSettings) (MonitorSample, error) {
	if s.proxyMgr == nil {
		return MonitorSample{}, errSpeedTestBlocked
	}
	probeCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	handle, err := s.proxyMgr.ResolveDialer(probeCtx, cfg.Proxy)
	if err != nil {
		return MonitorSample{}, err
	}
	defer handle.Close()

	st := runPacketLossWithHandle(probeCtx, 0, handle, PacketLossParams{
		Proxy:      cfg.Proxy,
		Count:      monitorPeriodicPackets,
		IntervalMs: monitorProbeIntervalMs,
		TimeoutMs:  monitorProbeTimeoutMs,
		Target:     cfg.Target,
	}, nil)
	if st.Error != "" && st.Sent == 0 {
		return MonitorSample{}, errSpeedTestBlocked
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
		st2 := runPacketLossWithHandle(probeCtx, 0, handle, PacketLossParams{
			Proxy:      cfg.Proxy,
			Count:      monitorBurstPackets,
			IntervalMs: monitorProbeIntervalMs,
			TimeoutMs:  monitorProbeTimeoutMs,
			Target:     cfg.Target,
		}, nil)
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
		Time:          time.Now().UnixMilli(),
		Device:        s.EffectiveDeviceName(),
		Proxy:         s.resolveMonitorProxyLabel(cfg.Proxy, handle),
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

	// 可选直连对照
	if cfg.CompareDirect && !handle.Direct && probeCtx.Err() == nil {
		dLoss, dAvg, ok := s.probeDirectBaseline(probeCtx)
		if ok {
			sample.HasDirect = true
			sample.DirectLossRate = dLoss
			sample.DirectAvgRTT = dAvg
		}
	}
	return sample, nil
}

func (s *Service) probeDirectBaseline(ctx context.Context) (float64, float64, bool) {
	if s.proxyMgr == nil {
		return 0, 0, false
	}
	directCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	dh, err := s.proxyMgr.ResolveDialer(directCtx, "DIRECT")
	if err != nil {
		return 0, 0, false
	}
	defer dh.Close()
	ds := runPacketLossWithHandle(directCtx, 0, dh, PacketLossParams{
		Proxy:      "DIRECT",
		Count:      monitorDirectPackets,
		IntervalMs: monitorProbeIntervalMs,
		TimeoutMs:  monitorProbeTimeoutMs,
		Target:     "auto",
	}, nil)
	if ds.Sent == 0 {
		return 0, 0, false
	}
	return ds.LossRate, ds.AvgRTT, true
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
		ID:         generateRecordID("mon"),
		Time:       time.Now().UnixMilli(),
		Device:     device,
		Proxy:      b.proxy,
		Mode:       MonitorModeContinuous,
		ProbeMode:  b.probeMode,
		Target:     b.target,
		Sent:       b.sent,
		Received:   b.received,
		Lost:       b.lost,
		LossRate:   lossRate,
		AvgRTT:     avgRTT,
		P95RTT:     p95RTT,
		Jitter:     jitter,
	}
}

func (s *Service) flushContinuousBucket(ctx context.Context, cfg MonitorSettings, b *continuousBucket, isDirect bool) {
	if b.sent < monitorMinFlushPackets {
		return
	}
	sample := b.toSample(s.EffectiveDeviceName())
	if cfg.CompareDirect && !isDirect && ctx.Err() == nil {
		if dLoss, dAvg, ok := s.probeDirectBaseline(ctx); ok {
			sample.HasDirect = true
			sample.DirectLossRate = dLoss
			sample.DirectAvgRTT = dAvg
		}
	}
	s.storeMu.Lock()
	_, _ = s.store.AppendMonitorSample(sample, cfg.RetentionDays)
	s.storeMu.Unlock()
}

func (s *Service) runContinuousMonitor(ctx context.Context, cfg MonitorSettings) {
	var (
		mu       sync.Mutex
		bucket   continuousBucket
		seq      uint32
		handle   *nodeproxy.DialerHandle
		pc       net.PacketConn
		remote   net.Addr
		httpURL  string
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
	}
	defer cleanup()

	setup := func() bool {
		cleanup()
		if s.proxyMgr == nil {
			return false
		}
		h, err := s.proxyMgr.ResolveDialer(ctx, cfg.Proxy)
		if err != nil {
			s.setMonitorError(err.Error())
			return false
		}
		handle = h
		s.setMonitorError("")
		if h.SupportUDP && h.ListenUDP != nil {
			if cands, err := resolveSTUNCandidates(cfg.Target, h.Direct); err == nil {
				if cand, conn, addr, _, ok := preflightSTUN(ctx, h, cands); ok {
					pc = conn
					remote = addr
					udpMode = true
					probeStr = PacketLossModeUDP
					target = cand.addr
					nonce = randomNonce()
					return true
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
		target = httpURL
		tr := &http.Transport{
			DialContext:       h.Dial,
			DisableKeepAlives: true,
		}
		httpCli = &http.Client{Transport: tr}
		return true
	}

	probeSingle := func() (rttMs float64, ok bool) {
		seq++
		timeout := time.Duration(monitorProbeTimeoutMs) * time.Millisecond
		if udpMode && pc != nil && remote != nil {
			pkt := buildSTUNBindingRequest(nonce, seq)
			start := time.Now()
			if _, err := pc.WriteTo(pkt[:], remote); err != nil {
				return 0, false
			}
			deadline := start.Add(timeout)
			buf := make([]byte, 1500)
			for time.Now().Before(deadline) {
				if ctx.Err() != nil {
					return 0, false
				}
				_ = pc.SetReadDeadline(deadline)
				n, _, err := pc.ReadFrom(buf)
				if err != nil {
					return 0, false
				}
				if gotSeq, _, valid := parseSTUNBindingResponse(buf[:n], nonce); valid && gotSeq == seq {
					return round2(float64(time.Since(start).Microseconds()) / 1000.0), true
				}
			}
			return 0, false
		}
		if httpCli != nil && httpURL != "" {
			reqCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			start := time.Now()
			req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, httpURL, nil)
			if err != nil {
				return 0, false
			}
			resp, err := httpCli.Do(req)
			if err != nil {
				return 0, false
			}
			_ = resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 400 {
				return round2(float64(time.Since(start).Microseconds()) / 1000.0), true
			}
		}
		return 0, false
	}

	bucketDur := time.Duration(cfg.BucketMinutes) * time.Minute
	stepDur := time.Duration(cfg.ContinuousSec) * time.Second
	ticker := time.NewTicker(stepDur)
	defer ticker.Stop()

	lastTick := time.Now()
	bucket.reset(s.resolveMonitorProxyLabel(cfg.Proxy, handle), probeStr, target)
	defer func() {
		mu.Lock()
		isDirect := handle != nil && handle.Direct
		bCopy := bucket
		mu.Unlock()
		flushCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		s.flushContinuousBucket(flushCtx, cfg, &bCopy, isDirect)
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			// 检测系统休眠/时钟跳跃，重置 socket 避免把休眠期间计入丢包
			gap := now.Sub(lastTick)
			lastTick = now
			if gap > stepDur*4 {
				cleanup()
				continue
			}
			if s.IsSpeedTestRunning() {
				continue
			}
			if handle == nil {
				if !setup() {
					continue
				}
				mu.Lock()
				if bucket.sent == 0 {
					bucket.reset(s.resolveMonitorProxyLabel(cfg.Proxy, handle), probeStr, target)
				}
				mu.Unlock()
			}
			rtt, ok := probeSingle()
			mu.Lock()
			bucket.sent++
			if ok {
				bucket.received++
				bucket.rtts = append(bucket.rtts, rtt)
			} else {
				bucket.lost++
			}
			actSent, actLost := bucket.sent, bucket.lost
			shouldFlush := now.Sub(bucket.startedAt) >= bucketDur
			var flushCopy continuousBucket
			var isDirect bool
			if shouldFlush {
				flushCopy = bucket
				isDirect = handle != nil && handle.Direct
				bucket.reset(s.resolveMonitorProxyLabel(cfg.Proxy, handle), probeStr, target)
				actSent, actLost = 0, 0
			}
			mu.Unlock()

			s.monMu.Lock()
			s.monActiveSent = actSent
			s.monActiveLost = actLost
			s.monMu.Unlock()

			if shouldFlush {
				s.flushContinuousBucket(ctx, cfg, &flushCopy, isDirect)
			}
		}
	}
}
