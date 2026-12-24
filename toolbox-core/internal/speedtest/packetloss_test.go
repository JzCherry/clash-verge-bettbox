package speedtest

import (
	"context"
	"encoding/binary"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"verge-toolbox/internal/nodeproxy"
)

func buildMockSTUNResponse(req []byte, ip net.IP, port uint16, useXor bool) []byte {
	var nonce [8]byte
	copy(nonce[:], req[8:16])
	seq := binary.BigEndian.Uint32(req[16:20])

	resp := make([]byte, 20+12)
	binary.BigEndian.PutUint16(resp[0:2], stunMsgBindingRes)
	binary.BigEndian.PutUint16(resp[2:4], 12)
	binary.BigEndian.PutUint32(resp[4:8], stunMagicCookie)
	copy(resp[8:16], nonce[:])
	binary.BigEndian.PutUint32(resp[16:20], seq)

	attrType := stunAttrMapped
	if useXor {
		attrType = stunAttrXorMapped
	}
	binary.BigEndian.PutUint16(resp[20:22], attrType)
	binary.BigEndian.PutUint16(resp[22:24], 8)
	resp[24] = 0
	resp[25] = 0x01 // IPv4

	p := port
	ip4 := ip.To4()
	var addrBytes [4]byte
	copy(addrBytes[:], ip4)
	if useXor {
		p ^= uint16(stunMagicCookie >> 16)
		for i := 0; i < 4; i++ {
			addrBytes[i] ^= resp[4+i]
		}
	}
	binary.BigEndian.PutUint16(resp[26:28], p)
	copy(resp[28:32], addrBytes[:])
	return resp
}

func TestSTUNCodecAndXorMappedAddress(t *testing.T) {
	var nonce [8]byte = [8]byte{1, 2, 3, 4, 5, 6, 7, 8}
	req := buildSTUNBindingRequest(nonce, 42)
	if len(req) != 20 {
		t.Fatalf("expected 20-byte request, got %d", len(req))
	}

	raw := buildMockSTUNResponse(req[:], net.ParseIP("203.0.113.10"), 54321, true)
	seq, mapped, ok := parseSTUNBindingResponse(raw, nonce)
	if !ok {
		t.Fatalf("expected valid STUN response")
	}
	if seq != 42 {
		t.Fatalf("expected seq 42, got %d", seq)
	}
	if mapped != "203.0.113.10:54321" {
		t.Fatalf("expected mapped 203.0.113.10:54321, got %s", mapped)
	}

	// Wrong nonce should be rejected
	var badNonce [8]byte = [8]byte{9, 9, 9, 9, 9, 9, 9, 9}
	if _, _, ok := parseSTUNBindingResponse(raw, badNonce); ok {
		t.Fatalf("expected wrong nonce to fail validation")
	}

	// Non-XOR MAPPED-ADDRESS fallback
	rawPlain := buildMockSTUNResponse(req[:], net.ParseIP("198.51.100.7"), 40000, false)
	_, mappedPlain, ok := parseSTUNBindingResponse(rawPlain, nonce)
	if !ok || mappedPlain != "198.51.100.7:40000" {
		t.Fatalf("expected plain mapped addr, got ok=%v addr=%s", ok, mappedPlain)
	}
}

func TestPacketLossMetricsAndGrade(t *testing.T) {
	base := time.Now().Add(-5 * time.Second)
	sentAt := make([]time.Time, 6)
	for i := 1; i <= 5; i++ {
		sentAt[i] = base.Add(time.Duration(i*100) * time.Millisecond)
	}
	st := PacketLossState{
		Count:     5,
		TimeoutMs: 1000,
		Packets: []PacketSample{
			{Seq: 1, Status: PacketStatusOK, RTT: 10},
			{Seq: 2, Status: PacketStatusOK, RTT: 20},
			{Seq: 3, Status: PacketStatusPending}, // will be marked lost on final
			{Seq: 4, Status: PacketStatusOK, RTT: 100},
			{Seq: 5, Status: PacketStatusOOO, RTT: 30},
		},
		OutOfOrder: 1,
	}
	recomputePacketLossMetrics(&st, sentAt, []float64{10, 20, 100, 30}, time.Now(), true)

	if st.Sent != 5 || st.Received != 4 || st.Lost != 1 {
		t.Fatalf("unexpected counts: sent=%d rx=%d lost=%d", st.Sent, st.Received, st.Lost)
	}
	if math.Abs(st.LossRate-20.0) > 0.01 {
		t.Fatalf("expected loss rate 20%%, got %v", st.LossRate)
	}
	if st.MinRTT != 10 || st.MaxRTT != 100 || math.Abs(st.AvgRTT-40) > 0.01 {
		t.Fatalf("unexpected rtt stats: min=%v avg=%v max=%v", st.MinRTT, st.AvgRTT, st.MaxRTT)
	}
	if st.P95RTT != 100 {
		t.Fatalf("expected p95 100, got %v", st.P95RTT)
	}
	// diffs: |20-10|=10, |100-20|=80, |30-100|=70 => avg = 160/3 = 53.33
	if math.Abs(st.Jitter-53.33) > 0.05 {
		t.Fatalf("expected jitter ~53.33, got %v", st.Jitter)
	}
	if st.Grade != GradePoor {
		t.Fatalf("expected grade poor for 20%% loss, got %s", st.Grade)
	}
}

func TestRunUDPPacketLossWithMockSTUNServer(t *testing.T) {
	srvConn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = srvConn.Close() }()

	// 预检使用单独的 nonce；主探测的 nonce 与预检不同，且依次发送 seq 1..10
	// 通过记录第一次出现的 nonce（预检）来精确区分主探测阶段
	var preflightNonce [8]byte
	var hasPreflight atomic.Bool
	done := make(chan struct{})
	defer close(done)
	go func() {
		buf := make([]byte, 1500)
		for {
			_ = srvConn.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
			n, addr, err := srvConn.ReadFrom(buf)
			if err != nil {
				select {
				case <-done:
					return
				default:
					continue
				}
			}
			if n < 20 {
				continue
			}
			req := append([]byte(nil), buf[:n]...)
			var nonce [8]byte
			copy(nonce[:], req[8:16])
			if !hasPreflight.Load() {
				preflightNonce = nonce
				hasPreflight.Store(true)
			}
			isMainProbe := nonce != preflightNonce
			seq := binary.BigEndian.Uint32(req[16:20])
			resp := buildMockSTUNResponse(req, net.ParseIP("203.0.113.55"), 12345, true)

			// 模拟丢包（seq 3 和 seq 7）
			if isMainProbe && (seq == 3 || seq == 7) {
				continue
			}
			// 模拟乱序（seq 4 延迟 90ms，使 seq 5 先返回）
			if isMainProbe && seq == 4 {
				go func(r []byte, to net.Addr) {
					time.Sleep(90 * time.Millisecond)
					_, _ = srvConn.WriteTo(r, to)
				}(resp, addr)
				continue
			}
			_, _ = srvConn.WriteTo(resp, addr)
			// 模拟重复包（seq 2 返回两次）
			if isMainProbe && seq == 2 {
				_, _ = srvConn.WriteTo(resp, addr)
			}
		}
	}()

	handle := &nodeproxy.DialerHandle{
		Direct:     true,
		Chains:     []string{"DIRECT"},
		SupportUDP: true,
		ListenUDP: func(ctx context.Context, address string) (net.PacketConn, net.Addr, error) {
			pc, err := net.ListenPacket("udp", "127.0.0.1:0")
			if err != nil {
				return nil, nil, err
			}
			udpAddr, err := net.ResolveUDPAddr("udp", address)
			if err != nil {
				_ = pc.Close()
				return nil, nil, err
			}
			return pc, udpAddr, nil
		},
		Close: func() {},
	}

	st := runPacketLossWithHandle(context.Background(), 7, handle, PacketLossParams{
		Count:      10,
		IntervalMs: 30,
		TimeoutMs:  350,
		Target:     srvConn.LocalAddr().String(),
	}, nil)

	if st.Error != "" || st.Running || st.Phase != plPhaseDone {
		t.Fatalf("unexpected final state: running=%v phase=%s err=%s (%s)", st.Running, st.Phase, st.Error, st.ErrorDetail)
	}
	if st.Mode != PacketLossModeUDP || st.Fallback {
		t.Fatalf("expected UDP mode without fallback, got mode=%s fallback=%v", st.Mode, st.Fallback)
	}
	if st.MappedAddr != "203.0.113.55:12345" {
		t.Fatalf("expected mapped addr 203.0.113.55:12345, got %s", st.MappedAddr)
	}
	if st.Sent != 10 || st.Lost != 2 || st.Received != 8 {
		t.Fatalf("expected sent=10 rx=8 lost=2, got sent=%d rx=%d lost=%d", st.Sent, st.Received, st.Lost)
	}
	if math.Abs(st.LossRate-20.0) > 0.01 {
		t.Fatalf("expected loss rate 20%%, got %v", st.LossRate)
	}
	if st.OutOfOrder < 1 {
		t.Fatalf("expected at least 1 out-of-order packet, got %d", st.OutOfOrder)
	}
	if st.Duplicate != 1 {
		t.Fatalf("expected 1 duplicate packet, got %d", st.Duplicate)
	}
}

func TestRunPacketLossHTTPFallbackWhenUDPUnsupported(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		// 跳过第一次预检，之后每第 4 个包返回 503 模拟失败
		if n > 1 && n%4 == 0 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	origProxyURLs := httpLossProbeURLsProxy
	defer func() { httpLossProbeURLsProxy = origProxyURLs }()
	httpLossProbeURLsProxy = []string{srv.URL + "/generate_204"}

	handle := &nodeproxy.DialerHandle{
		Direct:     false,
		Chains:     []string{"TestNode"},
		SupportUDP: false,
		Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, network, address)
		},
		Close: func() {},
	}

	st := runPacketLossWithHandle(context.Background(), 9, handle, PacketLossParams{
		Count:      10,
		IntervalMs: 25,
		TimeoutMs:  800,
		Target:     "auto",
	}, nil)

	if st.Mode != PacketLossModeHTTP || !st.Fallback || st.FallbackReason != fallbackUDPUnsupported {
		t.Fatalf("expected http fallback (udp_unsupported), got mode=%s fallback=%v reason=%s", st.Mode, st.Fallback, st.FallbackReason)
	}
	if st.Sent != 10 || st.Lost == 0 || st.Received+st.Lost != 10 {
		t.Fatalf("unexpected http fallback counts: sent=%d rx=%d lost=%d", st.Sent, st.Received, st.Lost)
	}
	if st.Error != "" {
		t.Fatalf("unexpected error: %s", st.Error)
	}
}

func TestServicePacketLossSubscribeAndCancel(t *testing.T) {
	mgr := nodeproxy.NewManager("", "", "")
	svc := NewService(t.TempDir(), mgr)

	ch, unsub := svc.SubscribePacketLoss()
	defer unsub()

	// Initial idle frame
	first := <-ch
	if first.Running {
		t.Fatalf("expected initial idle state")
	}

	// Cancel when idle
	if svc.CancelPacketLoss() {
		t.Fatalf("expected false cancelling idle task")
	}

	// Start with invalid target so it completes cleanly right away without network
	st := svc.StartPacketLoss(PacketLossParams{
		Proxy:  "DIRECT",
		Count:  10,
		Target: "bad-target-without-port",
	})
	if !st.Running {
		t.Fatalf("expected running initial state")
	}
	deadline := time.After(3 * time.Second)
	for {
		select {
		case msg := <-ch:
			if !msg.Running && msg.RunID == st.RunID {
				if msg.Error == "" {
					t.Fatalf("expected error for invalid STUN target")
				}
				return
			}
		case <-deadline:
			t.Fatalf("timed out waiting for packet loss completion event")
		}
	}
}
