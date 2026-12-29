package speedtest

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

const (
	defaultPacketLossCount      = 50
	minPacketLossCount          = 10
	maxPacketLossCount          = 200
	defaultPacketLossIntervalMs = 80
	minPacketLossIntervalMs     = 20
	maxPacketLossIntervalMs     = 500
	defaultPacketLossTimeoutMs  = 1500
	minPacketLossTimeoutMs      = 300
	maxPacketLossTimeoutMs      = 5000

	stunMagicCookie   uint32 = 0x2112A442
	stunMsgBindingReq uint16 = 0x0001
	stunMsgBindingRes uint16 = 0x0101
	stunAttrMapped    uint16 = 0x0001
	stunAttrXorMapped uint16 = 0x0020

	packetLossPushInterval = 150 * time.Millisecond
	httpMaxConcurrentProbe = 16
	stunPreflightAttempts  = 2
	stunPreflightGap       = 180 * time.Millisecond
	stunPreflightTimeout   = 1000 * time.Millisecond

	fallbackUDPUnsupported = "udp_unsupported"
	fallbackUDPUnreachable = "udp_unreachable"

	plPhaseConnecting = "connecting"
	plPhaseProbing    = "probing"
	plPhaseDone       = "done"
)

var (
	stunTargetCloudflare = "stun.cloudflare.com:3478"
	stunTargetGoogle     = "stun.l.google.com:19302"
	stunTargetMiWiFi     = "stun.miwifi.com:3478"
	stunTargetBilibili   = "stun.chat.bilibili.com:3478"
	stunTargetQQ         = "stun.qq.com:3478"

	httpLossProbeURLsProxy = []string{
		"https://cp.cloudflare.com/generate_204",
		"https://www.gstatic.com/generate_204",
	}
	httpLossProbeURLsDirect = []string{
		"http://connect.rom.miui.com/generate_204",
		"http://connectivitycheck.platform.hicloud.com/generate_204",
		"http://wifi.vivo.com.cn/generate_204",
	}
)

type stunCandidate struct {
	label string
	addr  string
}

func normalizePacketLossParams(p PacketLossParams) PacketLossParams {
	p.Proxy = strings.TrimSpace(p.Proxy)
	p.Target = strings.TrimSpace(p.Target)
	if p.Target == "" {
		p.Target = "auto"
	}
	if p.Count <= 0 {
		p.Count = defaultPacketLossCount
	} else if p.Count < minPacketLossCount {
		p.Count = minPacketLossCount
	} else if p.Count > maxPacketLossCount {
		p.Count = maxPacketLossCount
	}
	if p.IntervalMs <= 0 {
		p.IntervalMs = defaultPacketLossIntervalMs
	} else if p.IntervalMs < minPacketLossIntervalMs {
		p.IntervalMs = minPacketLossIntervalMs
	} else if p.IntervalMs > maxPacketLossIntervalMs {
		p.IntervalMs = maxPacketLossIntervalMs
	}
	if p.TimeoutMs <= 0 {
		p.TimeoutMs = defaultPacketLossTimeoutMs
	} else if p.TimeoutMs < minPacketLossTimeoutMs {
		p.TimeoutMs = minPacketLossTimeoutMs
	} else if p.TimeoutMs > maxPacketLossTimeoutMs {
		p.TimeoutMs = maxPacketLossTimeoutMs
	}
	return p
}

func resolveSTUNCandidates(target string, direct bool) ([]stunCandidate, error) {
	switch strings.ToLower(strings.TrimSpace(target)) {
	case "", "auto":
		if direct {
			return []stunCandidate{
				{label: "bilibili", addr: stunTargetBilibili},
				{label: "miwifi", addr: stunTargetMiWiFi},
				{label: "cloudflare", addr: stunTargetCloudflare},
				{label: "google", addr: stunTargetGoogle},
			}, nil
		}
		return []stunCandidate{
			{label: "cloudflare", addr: stunTargetCloudflare},
			{label: "google", addr: stunTargetGoogle},
			{label: "miwifi", addr: stunTargetMiWiFi},
		}, nil
	case "domestic":
		// 仅使用实测零限流的国内 STUN（miwifi 易限流假丢包、qq 无响应），不可达时自动降级至国内 HTTP 204
		return []stunCandidate{
			{label: "bilibili", addr: stunTargetBilibili},
		}, nil
	case "cloudflare":
		return []stunCandidate{{label: "cloudflare", addr: stunTargetCloudflare}}, nil
	case "google":
		return []stunCandidate{{label: "google", addr: stunTargetGoogle}}, nil
	case "miwifi":
		return []stunCandidate{{label: "miwifi", addr: stunTargetMiWiFi}}, nil
	default:
		host, portStr, err := net.SplitHostPort(target)
		if err != nil || strings.TrimSpace(host) == "" {
			return nil, errors.New("invalid STUN target, expected host:port")
		}
		port, err := strconv.Atoi(portStr)
		if err != nil || port < 1 || port > 65535 {
			return nil, errors.New("invalid STUN target port")
		}
		return []stunCandidate{{label: "custom", addr: target}}, nil
	}
}

func buildSTUNBindingRequest(nonce [8]byte, seq uint32) [20]byte {
	var pkt [20]byte
	binary.BigEndian.PutUint16(pkt[0:2], stunMsgBindingReq)
	binary.BigEndian.PutUint16(pkt[2:4], 0)
	binary.BigEndian.PutUint32(pkt[4:8], stunMagicCookie)
	copy(pkt[8:16], nonce[:])
	binary.BigEndian.PutUint32(pkt[16:20], seq)
	return pkt
}

func parseSTUNBindingResponse(pkt []byte, expectedNonce [8]byte) (seq uint32, mappedAddr string, ok bool) {
	if len(pkt) < 20 {
		return 0, "", false
	}
	msgType := binary.BigEndian.Uint16(pkt[0:2])
	msgLen := int(binary.BigEndian.Uint16(pkt[2:4]))
	cookie := binary.BigEndian.Uint32(pkt[4:8])
	if msgType != stunMsgBindingRes || cookie != stunMagicCookie {
		return 0, "", false
	}
	for i := 0; i < 8; i++ {
		if pkt[8+i] != expectedNonce[i] {
			return 0, "", false
		}
	}
	seq = binary.BigEndian.Uint32(pkt[16:20])

	end := 20 + msgLen
	if end > len(pkt) {
		end = len(pkt)
	}
	var fallbackMapped string
	for off := 20; off+4 <= end; {
		attrType := binary.BigEndian.Uint16(pkt[off : off+2])
		attrLen := int(binary.BigEndian.Uint16(pkt[off+2 : off+4]))
		off += 4
		if off+attrLen > end {
			break
		}
		val := pkt[off : off+attrLen]
		switch attrType {
		case stunAttrXorMapped:
			if addr := parseSTUNAddress(val, true, pkt[4:20]); addr != "" {
				mappedAddr = addr
			}
		case stunAttrMapped:
			if fallbackMapped == "" {
				fallbackMapped = parseSTUNAddress(val, false, pkt[4:20])
			}
		}
		// STUN 属性按 4 字节对齐填充
		off += (attrLen + 3) &^ 3
	}
	if mappedAddr == "" {
		mappedAddr = fallbackMapped
	}
	return seq, mappedAddr, true
}

func parseSTUNAddress(val []byte, xor bool, headerCookieAndTx []byte) string {
	if len(val) < 4 {
		return ""
	}
	family := val[1]
	port := binary.BigEndian.Uint16(val[2:4])
	if xor {
		port ^= uint16(stunMagicCookie >> 16)
	}
	switch family {
	case 0x01: // IPv4
		if len(val) < 8 {
			return ""
		}
		ip := make(net.IP, 4)
		copy(ip, val[4:8])
		if xor {
			for i := 0; i < 4; i++ {
				ip[i] ^= headerCookieAndTx[i]
			}
		}
		return net.JoinHostPort(ip.String(), strconv.Itoa(int(port)))
	case 0x02: // IPv6
		if len(val) < 20 {
			return ""
		}
		ip := make(net.IP, 16)
		copy(ip, val[4:20])
		if xor {
			for i := 0; i < 16; i++ {
				ip[i] ^= headerCookieAndTx[i]
			}
		}
		return net.JoinHostPort(ip.String(), strconv.Itoa(int(port)))
	default:
		return ""
	}
}

func clonePacketLossState(st PacketLossState) PacketLossState {
	if st.Outbound != nil {
		cp := *st.Outbound
		cp.Chains = slices.Clone(st.Outbound.Chains)
		st.Outbound = &cp
	}
	if st.Packets != nil {
		st.Packets = slices.Clone(st.Packets)
	}
	return st
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func gradePacketLoss(lossRate, avgRTT, jitter float64) string {
	switch {
	case lossRate == 0 && avgRTT <= 120 && jitter <= 25:
		return GradeExcellent
	case lossRate <= 1 && avgRTT <= 220 && jitter <= 60:
		return GradeGood
	case lossRate <= 5:
		return GradeFair
	default:
		return GradePoor
	}
}

func recomputePacketLossMetrics(st *PacketLossState, sentAt []time.Time, arrivalRTTs []float64, now time.Time, final bool) {
	timeout := time.Duration(st.TimeoutMs) * time.Millisecond
	sent := 0
	received := 0
	lost := 0
	var rtts []float64
	var minRTT, maxRTT, sumRTT float64

	for i := range st.Packets {
		p := &st.Packets[i]
		seq := p.Seq
		hasSent := seq > 0 && seq < len(sentAt) && !sentAt[seq].IsZero()
		if hasSent {
			sent++
		}
		switch p.Status {
		case PacketStatusOK, PacketStatusOOO:
			received++
			rtt := p.RTT
			rtts = append(rtts, rtt)
			sumRTT += rtt
			if received == 1 || rtt < minRTT {
				minRTT = rtt
			}
			if received == 1 || rtt > maxRTT {
				maxRTT = rtt
			}
		case PacketStatusLost:
			lost++
		default:
			if hasSent && (final || now.Sub(sentAt[seq]) >= timeout) {
				p.Status = PacketStatusLost
				lost++
			}
		}
	}

	st.Sent = sent
	st.Received = received
	st.Lost = lost
	if sent > 0 {
		st.LossRate = round2(float64(lost) / float64(sent) * 100)
	} else {
		st.LossRate = 0
	}
	if received > 0 {
		st.MinRTT = round2(minRTT)
		st.MaxRTT = round2(maxRTT)
		st.AvgRTT = round2(sumRTT / float64(received))
		slices.Sort(rtts)
		idx := int(math.Ceil(0.95*float64(len(rtts)))) - 1
		if idx < 0 {
			idx = 0
		}
		if idx >= len(rtts) {
			idx = len(rtts) - 1
		}
		st.P95RTT = round2(rtts[idx])
	} else {
		st.MinRTT = 0
		st.MaxRTT = 0
		st.AvgRTT = 0
		st.P95RTT = 0
	}

	if len(arrivalRTTs) >= 2 {
		var diffSum float64
		for i := 1; i < len(arrivalRTTs); i++ {
			diff := arrivalRTTs[i] - arrivalRTTs[i-1]
			if diff < 0 {
				diff = -diff
			}
			diffSum += diff
		}
		st.Jitter = round2(diffSum / float64(len(arrivalRTTs)-1))
	} else {
		st.Jitter = 0
	}

	if sent > 0 && (received > 0 || lost > 0) {
		st.Grade = gradePacketLoss(st.LossRate, st.AvgRTT, st.Jitter)
	} else {
		st.Grade = ""
	}
}

func randomNonce() [8]byte {
	var nonce [8]byte
	_, _ = rand.Read(nonce[:])
	return nonce
}

func newInitialPackets(count int) []PacketSample {
	packets := make([]PacketSample, count)
	for i := range count {
		packets[i] = PacketSample{
			Seq:    i + 1,
			Status: PacketStatusPending,
		}
	}
	return packets
}

func classifyPacketLossError(ctx context.Context, err error) string {
	if errors.Is(ctx.Err(), context.Canceled) {
		return ErrCancelled
	}
	if errors.Is(err, nodeproxy.ErrProxyRejected) {
		return ErrRejected
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return ErrTimeout
	}
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "timeout") {
			return ErrTimeout
		}
	}
	return ErrUnavailable
}

func preflightSTUN(ctx context.Context, handle *nodeproxy.DialerHandle, candidates []stunCandidate) (stunCandidate, net.PacketConn, net.Addr, string, bool) {
	buf := make([]byte, 1500)
	for _, cand := range candidates {
		if ctx.Err() != nil {
			return stunCandidate{}, nil, nil, "", false
		}
		pc, remote, err := handle.ListenUDP(ctx, cand.addr)
		if err != nil {
			continue
		}
		nonce := randomNonce()
		matched := false
		mapped := ""
		for attempt := 1; attempt <= stunPreflightAttempts; attempt++ {
			if ctx.Err() != nil {
				_ = pc.Close()
				return stunCandidate{}, nil, nil, "", false
			}
			req := buildSTUNBindingRequest(nonce, uint32(attempt))
			if _, err := pc.WriteTo(req[:], remote); err != nil {
				break
			}
			deadline := time.Now().Add(stunPreflightTimeout)
			for time.Now().Before(deadline) {
				if ctx.Err() != nil {
					_ = pc.Close()
					return stunCandidate{}, nil, nil, "", false
				}
				wait := time.Until(deadline)
				if wait > 120*time.Millisecond {
					wait = 120 * time.Millisecond
				}
				_ = pc.SetReadDeadline(time.Now().Add(wait))
				n, _, err := pc.ReadFrom(buf)
				if err != nil {
					if ne, ok := err.(net.Error); ok && ne.Timeout() {
						continue
					}
					break
				}
				if _, m, ok := parseSTUNBindingResponse(buf[:n], nonce); ok {
					matched = true
					mapped = m
					break
				}
			}
			if matched {
				return cand, pc, remote, mapped, true
			}
			if attempt < stunPreflightAttempts {
				select {
				case <-ctx.Done():
					_ = pc.Close()
					return stunCandidate{}, nil, nil, "", false
				case <-time.After(stunPreflightGap):
				}
			}
		}
		_ = pc.Close()
	}
	return stunCandidate{}, nil, nil, "", false
}

// resolveHTTPProbeSpec 将预设名或自定义 URL 解析为端到端 HTTPS 探测参数。
func resolveHTTPProbeSpec(httpTarget string, direct bool) (targetURL, method, label string) {
	if direct {
		return "http://connect.rom.miui.com/generate_204", http.MethodGet, "miui"
	}
	raw := strings.TrimSpace(httpTarget)
	switch strings.ToLower(raw) {
	case "", "google":
		return "https://www.google.com/generate_204", http.MethodGet, "google"
	case "youtube":
		return "https://www.youtube.com/generate_204", http.MethodGet, "youtube"
	case "github":
		return "https://github.com/favicon.ico", http.MethodHead, "github"
	case "openai":
		return "https://api.openai.com/v1/models", http.MethodGet, "openai"
	case "cloudflare":
		return "https://cp.cloudflare.com/generate_204", http.MethodGet, "cloudflare"
	default:
		lower := strings.ToLower(raw)
		if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
			lbl := "custom"
			if u, err := url.Parse(raw); err == nil && u.Host != "" {
				lbl = u.Host
			}
			m := http.MethodHead
			if strings.Contains(lower, "generate_204") || strings.Contains(lower, "/api/") {
				m = http.MethodGet
			}
			return raw, m, lbl
		}
		return "https://www.google.com/generate_204", http.MethodGet, "google"
	}
}

func runPacketLossWithHandle(
	ctx context.Context,
	runID uint64,
	handle *nodeproxy.DialerHandle,
	params PacketLossParams,
	onUpdate func(PacketLossState),
) PacketLossState {
	params = normalizePacketLossParams(params)
	st := PacketLossState{
		RunID:      runID,
		Running:    true,
		Phase:      plPhaseConnecting,
		Direct:     handle.Direct,
		Outbound:   &Outbound{Chains: slices.Clone(handle.Chains)},
		Count:      params.Count,
		IntervalMs: params.IntervalMs,
		TimeoutMs:  params.TimeoutMs,
		Packets:    newInitialPackets(params.Count),
	}
	push := func(snapshot PacketLossState) {
		if onUpdate != nil {
			onUpdate(snapshot)
		}
	}
	push(clonePacketLossState(st))

	// 显式指定 HTTP/HTTPS 端到端探测模式时跳过 UDP STUN 预检
	if strings.EqualFold(strings.TrimSpace(params.ProbeMode), PacketLossModeHTTP) {
		return runHTTPPacketLossWithTarget(ctx, handle, st, params.HTTPURL, push)
	}

	candidates, err := resolveSTUNCandidates(params.Target, handle.Direct)
	if err != nil {
		st.Running = false
		st.Phase = plPhaseDone
		st.Error = ErrUnavailable
		st.ErrorDetail = err.Error()
		push(clonePacketLossState(st))
		return st
	}

	if handle.SupportUDP && handle.ListenUDP != nil {
		cand, pc, remote, mapped, ok := preflightSTUN(ctx, handle, candidates)
		if ctx.Err() != nil {
			if pc != nil {
				_ = pc.Close()
			}
			st.Running = false
			st.Phase = plPhaseDone
			st.Error = ErrCancelled
			st.ErrorDetail = ctx.Err().Error()
			push(clonePacketLossState(st))
			return st
		}
		if ok {
			defer func() { _ = pc.Close() }()
			return runUDPPacketLoss(ctx, pc, remote, cand, mapped, st, push)
		}
		st.Fallback = true
		st.FallbackReason = fallbackUDPUnreachable
	} else {
		st.Fallback = true
		st.FallbackReason = fallbackUDPUnsupported
	}

	return runHTTPPacketLoss(ctx, handle, st, push)
}

func runUDPPacketLoss(
	ctx context.Context,
	pc net.PacketConn,
	remote net.Addr,
	cand stunCandidate,
	mappedAddr string,
	initial PacketLossState,
	push func(PacketLossState),
) PacketLossState {
	var mu sync.Mutex
	st := initial
	st.Mode = PacketLossModeUDP
	st.Phase = plPhaseProbing
	st.Target = cand.addr
	st.TargetLabel = cand.label
	st.MappedAddr = mappedAddr

	nonce := randomNonce()
	sentAt := make([]time.Time, st.Count+1)
	receivedSeen := make([]bool, st.Count+1)
	arrivalRTTs := make([]float64, 0, st.Count)
	maxSeqSeen := 0

	push(clonePacketLossState(st))

	recvCtx, stopRecv := context.WithCancel(ctx)
	allReceivedCh := make(chan struct{})
	var allReceivedOnce sync.Once
	recvDone := make(chan struct{})

	go func() {
		defer close(recvDone)
		buf := make([]byte, 1500)
		for recvCtx.Err() == nil {
			_ = pc.SetReadDeadline(time.Now().Add(120 * time.Millisecond))
			n, _, err := pc.ReadFrom(buf)
			if err != nil {
				if ne, ok := err.(net.Error); ok && ne.Timeout() {
					continue
				}
				if recvCtx.Err() != nil {
					return
				}
				time.Sleep(20 * time.Millisecond)
				continue
			}
			seqU32, mapped, ok := parseSTUNBindingResponse(buf[:n], nonce)
			if !ok {
				continue
			}
			seq := int(seqU32)
			now := time.Now()

			mu.Lock()
			if seq < 1 || seq > st.Count || sentAt[seq].IsZero() {
				mu.Unlock()
				continue
			}
			if receivedSeen[seq] {
				st.Duplicate++
				mu.Unlock()
				continue
			}
			rttMs := float64(now.Sub(sentAt[seq]).Microseconds()) / 1000.0
			if rttMs > float64(st.TimeoutMs) {
				mu.Unlock()
				continue
			}
			receivedSeen[seq] = true
			idx := seq - 1
			if seq < maxSeqSeen {
				st.Packets[idx].Status = PacketStatusOOO
				st.OutOfOrder++
			} else {
				st.Packets[idx].Status = PacketStatusOK
				maxSeqSeen = seq
			}
			st.Packets[idx].RTT = round2(rttMs)
			if mapped != "" && st.MappedAddr == "" {
				st.MappedAddr = mapped
			}
			arrivalRTTs = append(arrivalRTTs, rttMs)
			recomputePacketLossMetrics(&st, sentAt, arrivalRTTs, now, false)
			doneAll := st.Received+countImmediateLost(st.Packets) >= st.Count && st.Sent == st.Count
			mu.Unlock()

			if doneAll {
				allReceivedOnce.Do(func() { close(allReceivedCh) })
			}
		}
	}()

	pushCtx, stopPush := context.WithCancel(ctx)
	pushDone := make(chan struct{})
	go func() {
		defer close(pushDone)
		ticker := time.NewTicker(packetLossPushInterval)
		defer ticker.Stop()
		for {
			select {
			case <-pushCtx.Done():
				return
			case <-ticker.C:
				mu.Lock()
				recomputePacketLossMetrics(&st, sentAt, arrivalRTTs, time.Now(), false)
				snap := clonePacketLossState(st)
				mu.Unlock()
				push(snap)
			}
		}
	}()

	interval := time.Duration(st.IntervalMs) * time.Millisecond
	for seq := 1; seq <= st.Count; seq++ {
		if ctx.Err() != nil {
			break
		}
		pkt := buildSTUNBindingRequest(nonce, uint32(seq))
		now := time.Now()
		mu.Lock()
		sentAt[seq] = now
		mu.Unlock()

		if _, err := pc.WriteTo(pkt[:], remote); err != nil {
			mu.Lock()
			st.Packets[seq-1].Status = PacketStatusLost
			mu.Unlock()
		}

		mu.Lock()
		st.Progress = float64(seq) / float64(st.Count) * 0.85
		mu.Unlock()

		if seq < st.Count {
			select {
			case <-ctx.Done():
			case <-time.After(interval):
			}
		}
	}

	if ctx.Err() == nil {
		waitTimer := time.NewTimer(time.Duration(st.TimeoutMs) * time.Millisecond)
		select {
		case <-ctx.Done():
		case <-allReceivedCh:
		case <-waitTimer.C:
		}
		waitTimer.Stop()
	}

	stopPush()
	<-pushDone
	stopRecv()
	<-recvDone

	mu.Lock()
	recomputePacketLossMetrics(&st, sentAt, arrivalRTTs, time.Now(), true)
	st.Running = false
	st.Phase = plPhaseDone
	st.Progress = 1
	if ctx.Err() != nil {
		st.Error = ErrCancelled
		st.ErrorDetail = ctx.Err().Error()
	}
	final := clonePacketLossState(st)
	mu.Unlock()

	push(final)
	return final
}

func countImmediateLost(packets []PacketSample) int {
	n := 0
	for _, p := range packets {
		if p.Status == PacketStatusLost {
			n++
		}
	}
	return n
}

func runHTTPPacketLoss(
	ctx context.Context,
	handle *nodeproxy.DialerHandle,
	initial PacketLossState,
	push func(PacketLossState),
) PacketLossState {
	return runHTTPPacketLossWithTarget(ctx, handle, initial, "", push)
}

func runHTTPPacketLossWithTarget(
	ctx context.Context,
	handle *nodeproxy.DialerHandle,
	initial PacketLossState,
	explicitTarget string,
	push func(PacketLossState),
) PacketLossState {
	explicitMode := strings.TrimSpace(explicitTarget) != ""
	var (
		targetURL   string
		probeMethod = http.MethodGet
		targetLabel = "http"
	)

	tr := &http.Transport{
		DialContext:         handle.Dial,
		DisableKeepAlives:   !explicitMode,
		MaxIdleConnsPerHost: 2,
		IdleConnTimeout:     30 * time.Second,
	}
	defer tr.CloseIdleConnections()
	client := &http.Client{
		Transport: tr,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	if explicitMode {
		targetURL, probeMethod, targetLabel = resolveHTTPProbeSpec(explicitTarget, handle.Direct)
		// 预热一次连接，复用 TLS 会话以测量更纯净的端到端往返 RTT，并避免高频 TLS 握手触发限流
		if ctx.Err() == nil {
			warmCtx, cancel := context.WithTimeout(ctx, time.Duration(max(initial.TimeoutMs, 2500))*time.Millisecond)
			if req, err := http.NewRequestWithContext(warmCtx, probeMethod, targetURL, nil); err == nil {
				req.Header.Set("User-Agent", "ClashBox-Monitor/1.0")
				if resp, err := client.Do(req); err == nil {
					_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
					_ = resp.Body.Close()
				}
			}
			cancel()
		}
	} else {
		probeURLs := httpLossProbeURLsProxy
		if handle.Direct {
			probeURLs = httpLossProbeURLsDirect
		}
		targetURL = probeURLs[0]
		// 快速挑选可用 HTTP 探活 URL
		for _, u := range probeURLs {
			if ctx.Err() != nil {
				break
			}
			reqCtx, cancel := context.WithTimeout(ctx, time.Duration(min(initial.TimeoutMs, 2000))*time.Millisecond)
			req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
			if err != nil {
				cancel()
				continue
			}
			resp, err := client.Do(req)
			if err == nil {
				_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
				_ = resp.Body.Close()
				cancel()
				if resp.StatusCode >= 200 && resp.StatusCode < 400 {
					targetURL = u
					break
				}
				continue
			}
			cancel()
		}
	}

	var mu sync.Mutex
	st := initial
	st.Mode = PacketLossModeHTTP
	st.Phase = plPhaseProbing
	st.Target = targetURL
	st.TargetLabel = targetLabel

	sentAt := make([]time.Time, st.Count+1)
	arrivalRTTs := make([]float64, 0, st.Count)
	maxSeqSeen := 0
	push(clonePacketLossState(st))

	pushCtx, stopPush := context.WithCancel(ctx)
	pushDone := make(chan struct{})
	go func() {
		defer close(pushDone)
		ticker := time.NewTicker(packetLossPushInterval)
		defer ticker.Stop()
		for {
			select {
			case <-pushCtx.Done():
				return
			case <-ticker.C:
				mu.Lock()
				recomputePacketLossMetrics(&st, sentAt, arrivalRTTs, time.Now(), false)
				snap := clonePacketLossState(st)
				mu.Unlock()
				push(snap)
			}
		}
	}()

	sem := make(chan struct{}, httpMaxConcurrentProbe)
	var wg sync.WaitGroup
	interval := time.Duration(st.IntervalMs) * time.Millisecond
	timeout := time.Duration(st.TimeoutMs) * time.Millisecond

	for seq := 1; seq <= st.Count; seq++ {
		if ctx.Err() != nil {
			break
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			break
		}
		if ctx.Err() != nil {
			break
		}
		start := time.Now()
		mu.Lock()
		sentAt[seq] = start
		st.Progress = float64(seq) / float64(st.Count) * 0.9
		mu.Unlock()

		wg.Add(1)
		go func(s int, started time.Time) {
			defer wg.Done()
			defer func() { <-sem }()

			reqCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			req, err := http.NewRequestWithContext(reqCtx, probeMethod, targetURL, nil)
			if err != nil {
				mu.Lock()
				st.Packets[s-1].Status = PacketStatusLost
				mu.Unlock()
				return
			}
			req.Header.Set("User-Agent", "ClashBox-Monitor/1.0")
			resp, err := client.Do(req)
			rttMs := float64(time.Since(started).Microseconds()) / 1000.0
			if err != nil {
				mu.Lock()
				if ctx.Err() == nil {
					st.Packets[s-1].Status = PacketStatusLost
				}
				mu.Unlock()
				return
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
			_ = resp.Body.Close()

			// 端到端真实网站探测中 2xx-4xx（如 API 401/重定向 301）均表明往返链路可达，5xx/超时/断连视为失败
			statusOK := resp.StatusCode >= 200 && resp.StatusCode < 400
			if explicitMode {
				statusOK = resp.StatusCode >= 200 && resp.StatusCode < 500
			}

			mu.Lock()
			if statusOK && rttMs <= float64(st.TimeoutMs) {
				if s < maxSeqSeen {
					st.Packets[s-1].Status = PacketStatusOOO
					st.OutOfOrder++
				} else {
					st.Packets[s-1].Status = PacketStatusOK
					maxSeqSeen = s
				}
				st.Packets[s-1].RTT = round2(rttMs)
				arrivalRTTs = append(arrivalRTTs, rttMs)
			} else {
				st.Packets[s-1].Status = PacketStatusLost
			}
			mu.Unlock()
		}(seq, start)

		if seq < st.Count {
			select {
			case <-ctx.Done():
			case <-time.After(interval):
			}
		}
	}

	wg.Wait()
	stopPush()
	<-pushDone

	mu.Lock()
	recomputePacketLossMetrics(&st, sentAt, arrivalRTTs, time.Now(), true)
	st.Running = false
	st.Phase = plPhaseDone
	st.Progress = 1
	if ctx.Err() != nil {
		st.Error = ErrCancelled
		st.ErrorDetail = ctx.Err().Error()
	}
	final := clonePacketLossState(st)
	mu.Unlock()

	push(final)
	return final
}

// PacketLossStatus 返回最近一次独立丢包检测状态。
func (s *Service) PacketLossStatus() PacketLossState {
	s.plRunMu.Lock()
	defer s.plRunMu.Unlock()
	return clonePacketLossState(s.plLastState)
}

// SubscribePacketLoss 订阅独立丢包检测的实时 SSE 状态帧。
func (s *Service) SubscribePacketLoss() (<-chan PacketLossState, func()) {
	ch := make(chan PacketLossState, 8)
	s.plSubMu.Lock()
	s.plSubSeq++
	id := s.plSubSeq
	s.plSubscribers[id] = ch
	s.plSubMu.Unlock()

	ch <- s.PacketLossStatus()

	return ch, func() {
		s.plSubMu.Lock()
		if existing, ok := s.plSubscribers[id]; ok {
			delete(s.plSubscribers, id)
			close(existing)
		}
		s.plSubMu.Unlock()
	}
}

func (s *Service) broadcastPacketLoss(st PacketLossState) {
	snap := clonePacketLossState(st)
	s.plRunMu.Lock()
	s.plLastState = snap
	s.plRunMu.Unlock()

	s.plSubMu.Lock()
	for _, ch := range s.plSubscribers {
		select {
		case ch <- clonePacketLossState(snap):
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- clonePacketLossState(snap):
			default:
			}
		}
	}
	s.plSubMu.Unlock()
}

// StartPacketLoss 异步启动一次独立丢包检测（若已有任务正在运行则自动中止旧任务）。
func (s *Service) StartPacketLoss(params PacketLossParams) PacketLossState {
	params = normalizePacketLossParams(params)
	ctx, cancel := context.WithCancel(context.Background())

	s.plRunMu.Lock()
	if s.plCancelFn != nil {
		s.plCancelFn()
	}
	s.plRunSeq++
	runID := s.plRunSeq
	s.plCancelFn = cancel
	initial := PacketLossState{
		RunID:      runID,
		Running:    true,
		Phase:      plPhaseConnecting,
		Count:      params.Count,
		IntervalMs: params.IntervalMs,
		TimeoutMs:  params.TimeoutMs,
		Packets:    newInitialPackets(params.Count),
	}
	s.plLastState = clonePacketLossState(initial)
	s.plRunMu.Unlock()

	s.broadcastPacketLoss(initial)

	go func() {
		defer cancel()
		if s.proxyMgr == nil {
			fail := initial
			fail.Running = false
			fail.Phase = plPhaseDone
			fail.Error = ErrUnavailable
			fail.ErrorDetail = "proxy manager not initialized"
			s.broadcastPacketLoss(fail)
			s.clearPacketLossCancel(runID)
			return
		}
		handle, err := s.proxyMgr.ResolveDialer(ctx, params.Proxy)
		if err != nil {
			fail := initial
			fail.Running = false
			fail.Phase = plPhaseDone
			fail.Error = classifyPacketLossError(ctx, err)
			fail.ErrorDetail = err.Error()
			s.broadcastPacketLoss(fail)
			s.clearPacketLossCancel(runID)
			return
		}
		defer handle.Close()

		final := runPacketLossWithHandle(ctx, runID, handle, params, func(st PacketLossState) {
			s.broadcastPacketLoss(st)
		})
		if final.Error == "" && final.Sent > 0 {
			compact := clonePacketLossState(final)
			compact.Packets = nil
			dev := s.EffectiveDeviceName()
			s.storeMu.Lock()
			_, _ = s.store.AppendPacketLossHistory(PacketLossRecord{
				ID:     generateRecordID("pl"),
				Time:   time.Now().UnixMilli(),
				Device: dev,
				Proxy:  params.Proxy,
				Result: compact,
			})
			s.storeMu.Unlock()
			s.TriggerAutoSyncAsync()
		}
		s.clearPacketLossCancel(runID)
	}()

	return clonePacketLossState(initial)
}

func (s *Service) clearPacketLossCancel(runID uint64) {
	s.plRunMu.Lock()
	if s.plRunSeq == runID {
		s.plCancelFn = nil
	}
	s.plRunMu.Unlock()
}

// CancelPacketLoss 中止正在运行的独立丢包检测任务。
func (s *Service) CancelPacketLoss() bool {
	s.plRunMu.Lock()
	cancel := s.plCancelFn
	s.plCancelFn = nil
	s.plRunMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}
