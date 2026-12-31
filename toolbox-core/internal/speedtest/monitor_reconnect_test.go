package speedtest

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func TestContinuousReconnectOnBrokenTransport(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		mu         sync.Mutex
		setupCount int
		cleanCount int
		sessionID  int
		sessionSeq int
		flushed    []MonitorSample
	)

	var totalProbes atomic.Int32
	doneCh := make(chan struct{})
	var closeOnce sync.Once

	runContinuousWorkerLoop(ctx, continuousWorkerDeps{
		stepDur:        5 * time.Millisecond,
		bucketDur:      10 * time.Second,
		sleepThreshold: 5 * time.Second,
		baseBackoff:    10 * time.Millisecond,
		maxBackoff:     50 * time.Millisecond,
		cooldownWindow: 100 * time.Millisecond,
		failThreshold:  3,
		fallbackLabel:  "VMRack-常规",
		setup: func() (continuousSessionInfo, bool) {
			mu.Lock()
			setupCount++
			sessionID = setupCount
			sessionSeq = 0
			mu.Unlock()
			return continuousSessionInfo{
				proxyLabel: "VMRack-常规",
				probeMode:  PacketLossModeUDP,
				target:     "stun.cloudflare.com:3478",
			}, true
		},
		cleanup: func() {
			mu.Lock()
			cleanCount++
			mu.Unlock()
		},
		probe: func() continuousProbeResult {
			mu.Lock()
			sid := sessionID
			sessionSeq++
			sseq := sessionSeq
			mu.Unlock()

			// 模拟第 1 条连接在第 3 包时发生 EOF/连接断开
			if sid == 1 && sseq >= 3 {
				return continuousProbeResult{broken: true}
			}
			if totalProbes.Add(1) >= 6 {
				closeOnce.Do(func() {
					cancel()
					close(doneCh)
				})
			}
			return continuousProbeResult{rttMs: 155.0, ok: true}
		},
		onFlush: func(_ context.Context, b continuousBucket, _ bool) {
			mu.Lock()
			flushed = append(flushed, b.toSample("MSI"))
			mu.Unlock()
		},
	})

	<-doneCh
	mu.Lock()
	defer mu.Unlock()

	if setupCount != 2 {
		t.Fatalf("expected exactly 2 setup calls (initial + immediate reconnect), got %d", setupCount)
	}
	if cleanCount < 2 {
		t.Fatalf("expected cleanup on broken transport + exit, got %d", cleanCount)
	}
	if len(flushed) != 1 {
		t.Fatalf("expected 1 flushed bucket on exit, got %d", len(flushed))
	}
	if flushed[0].Lost != 0 || flushed[0].Received != 6 {
		t.Fatalf("expected seamless recovery with 6 received / 0 lost, got rx=%d lost=%d", flushed[0].Received, flushed[0].Lost)
	}
}

func TestContinuousReconnectOnConsecutiveTimeouts(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		mu         sync.Mutex
		setupCount int
		sessionID  int
		sessionSeq int
		flushed    []MonitorSample
	)
	var probes atomic.Int32

	runContinuousWorkerLoop(ctx, continuousWorkerDeps{
		stepDur:        5 * time.Millisecond,
		bucketDur:      10 * time.Second,
		sleepThreshold: 5 * time.Second,
		baseBackoff:    10 * time.Millisecond,
		maxBackoff:     50 * time.Millisecond,
		cooldownWindow: 10 * time.Millisecond, // 立即允许重建
		failThreshold:  3,
		fallbackLabel:  "DMIT-常规",
		setup: func() (continuousSessionInfo, bool) {
			mu.Lock()
			setupCount++
			sessionID = setupCount
			sessionSeq = 0
			mu.Unlock()
			return continuousSessionInfo{
				proxyLabel: "DMIT-常规",
				probeMode:  PacketLossModeUDP,
				target:     "stun.cloudflare.com:3478",
			}, true
		},
		probe: func() continuousProbeResult {
			mu.Lock()
			sid := sessionID
			sessionSeq++
			sseq := sessionSeq
			mu.Unlock()

			// 第 1 条连接在第 2 包开始陷入静默黑洞（超时但不报错）
			if sid == 1 && sseq >= 2 {
				return continuousProbeResult{ok: false, broken: false}
			}
			if probes.Add(1) >= 4 {
				cancel()
			}
			return continuousProbeResult{rttMs: 148.0, ok: true}
		},
		onFlush: func(_ context.Context, b continuousBucket, _ bool) {
			mu.Lock()
			flushed = append(flushed, b.toSample("MSI"))
			mu.Unlock()
		},
	})

	mu.Lock()
	defer mu.Unlock()
	if setupCount != 2 {
		t.Fatalf("expected reconnect after 3 consecutive timeouts (setupCount=2), got %d", setupCount)
	}
	if len(flushed) != 1 || flushed[0].Lost != 3 || flushed[0].Received != 4 {
		t.Fatalf("expected 4 received and 3 lost before reconnect, got %+v", flushed)
	}
}

func TestContinuousNoReconnectOnTransientSingleTimeout(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		mu         sync.Mutex
		setupCount int
		probeIdx   int
		flushed    []MonitorSample
	)

	runContinuousWorkerLoop(ctx, continuousWorkerDeps{
		stepDur:        5 * time.Millisecond,
		bucketDur:      10 * time.Second,
		sleepThreshold: 5 * time.Second,
		baseBackoff:    10 * time.Millisecond,
		maxBackoff:     50 * time.Millisecond,
		cooldownWindow: 100 * time.Millisecond,
		failThreshold:  3,
		fallbackLabel:  "VMRack-抗丢包",
		setup: func() (continuousSessionInfo, bool) {
			mu.Lock()
			setupCount++
			mu.Unlock()
			return continuousSessionInfo{
				proxyLabel: "VMRack-抗丢包",
				probeMode:  PacketLossModeUDP,
				target:     "stun.cloudflare.com:3478",
			}, true
		},
		probe: func() continuousProbeResult {
			mu.Lock()
			probeIdx++
			idx := probeIdx
			mu.Unlock()
			if idx >= 7 {
				cancel()
			}
			// 偶发 2 次连续超时，不超过阈值 3，不应触发重建
			if idx == 2 || idx == 3 {
				return continuousProbeResult{ok: false}
			}
			return continuousProbeResult{rttMs: 160.0, ok: true}
		},
		onFlush: func(_ context.Context, b continuousBucket, _ bool) {
			mu.Lock()
			flushed = append(flushed, b.toSample("MSI"))
			mu.Unlock()
		},
	})

	mu.Lock()
	defer mu.Unlock()
	if setupCount != 1 {
		t.Fatalf("expected no reconnect on 2 transient timeouts, got setupCount=%d", setupCount)
	}
	if len(flushed) != 1 || flushed[0].Lost != 2 || flushed[0].Received != 5 {
		t.Fatalf("expected 5 received and 2 lost, got %+v", flushed)
	}
}

func TestContinuousReconnectBackoffAndRecovery(t *testing.T) {
	// 验证指数退避函数本身
	if d := calcReconnectBackoff(1, 5*time.Second, 30*time.Second); d != 5*time.Second {
		t.Fatalf("attempt 1 backoff = %v, want 5s", d)
	}
	if d := calcReconnectBackoff(2, 5*time.Second, 30*time.Second); d != 10*time.Second {
		t.Fatalf("attempt 2 backoff = %v, want 10s", d)
	}
	if d := calcReconnectBackoff(3, 5*time.Second, 30*time.Second); d != 20*time.Second {
		t.Fatalf("attempt 3 backoff = %v, want 20s", d)
	}
	if d := calcReconnectBackoff(4, 5*time.Second, 30*time.Second); d != 30*time.Second {
		t.Fatalf("attempt 4 backoff = %v, want 30s", d)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		mu         sync.Mutex
		setupCalls int
		ticks      int
		flushed    []MonitorSample
	)
	started := time.Now()

	runContinuousWorkerLoop(ctx, continuousWorkerDeps{
		stepDur:        5 * time.Millisecond,
		bucketDur:      10 * time.Second,
		sleepThreshold: 5 * time.Second,
		baseBackoff:    35 * time.Millisecond,
		maxBackoff:     80 * time.Millisecond,
		cooldownWindow: 100 * time.Millisecond,
		failThreshold:  3,
		fallbackLabel:  "TEST-NODE",
		setup: func() (continuousSessionInfo, bool) {
			mu.Lock()
			setupCalls++
			call := setupCalls
			mu.Unlock()
			// 前 2 次建连失败，第 3 次起恢复
			if call <= 2 {
				return continuousSessionInfo{}, false
			}
			return continuousSessionInfo{
				proxyLabel: "TEST-NODE",
				probeMode:  PacketLossModeUDP,
				target:     "stun.cloudflare.com:3478",
			}, true
		},
		probe: func() continuousProbeResult {
			mu.Lock()
			ticks++
			n := ticks
			mu.Unlock()
			if n >= 2 {
				cancel()
			}
			return continuousProbeResult{rttMs: 120.0, ok: true}
		},
		onFlush: func(_ context.Context, b continuousBucket, _ bool) {
			mu.Lock()
			flushed = append(flushed, b.toSample("MSI"))
			mu.Unlock()
		},
	})

	elapsed := time.Since(started)
	mu.Lock()
	defer mu.Unlock()

	if setupCalls != 3 {
		t.Fatalf("expected 3 setup attempts (2 failed + 1 recovered), got %d", setupCalls)
	}
	// 退避 35ms + 70ms = 105ms，验证确实存在退避节流
	if elapsed < 80*time.Millisecond {
		t.Fatalf("expected backoff delay >= 80ms, elapsed=%v", elapsed)
	}
	if len(flushed) != 1 {
		t.Fatalf("expected 1 flushed bucket, got %d", len(flushed))
	}
	// 退避期间依然计入丢包，不会丢失断网样本
	if flushed[0].Lost < 2 || flushed[0].Received != 2 {
		t.Fatalf("expected lost packets recorded during backoff and 2 recovered, got rx=%d lost=%d", flushed[0].Received, flushed[0].Lost)
	}
}

func TestQueryMonitorSamplesExcludesZeroRTTFromAverage(t *testing.T) {
	svc := NewService(t.TempDir(), nodeproxy.NewManager("", "", ""))
	defer svc.Stop()

	now := time.Now().UnixMilli()
	batch := []MonitorSample{
		{ID: "m-1", Time: now - 3000, Device: "MSI", Proxy: "VMRack-常规", LossRate: 0, AvgRTT: 160, P95RTT: 165},
		{ID: "m-2", Time: now - 2000, Device: "MSI", Proxy: "VMRack-常规", LossRate: 100, AvgRTT: 0, P95RTT: 0},
		{ID: "m-3", Time: now - 1000, Device: "MSI", Proxy: "VMRack-常规", LossRate: 0, AvgRTT: 140, P95RTT: 145},
	}
	if _, err := svc.store.AppendMonitorSamples(batch, 7); err != nil {
		t.Fatal(err)
	}
	q := svc.QueryMonitorSamples(24, "", "VMRack-常规")
	if q.AvgRTT != 150 {
		t.Fatalf("expected AvgRTT=150 (excluding 0ms dead sample), got %v", q.AvgRTT)
	}
	if q.AvgP95RTT != 155 {
		t.Fatalf("expected AvgP95RTT=155, got %v", q.AvgP95RTT)
	}
	if q.PeakLossRate != 100 {
		t.Fatalf("expected PeakLossRate=100, got %v", q.PeakLossRate)
	}
}
