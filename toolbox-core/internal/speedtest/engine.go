package speedtest

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/metacubex/http"
	"github.com/metacubex/http/httptrace"
	"github.com/metacubex/mihomo/component/ca"
	"github.com/metacubex/quic-go"
	"github.com/metacubex/quic-go/http3"
	mtls "github.com/metacubex/tls"

	"verge-toolbox/internal/nodeproxy"
)

const (
	defaultStreams     = 8
	maxStreams         = 16
	latencyProbeCount  = 20
	requestTimeout     = 8 * time.Second
	sampleInterval     = 100 * time.Millisecond
	pushInterval       = 200 * time.Millisecond
	loadedInterval     = 400 * time.Millisecond
	rampUpRatio        = 0.3
	defaultTargetBytes = 25_000_000
)

var (
	appleSpeedTestConfigURL = "https://mensura.cdn-apple.com/api/v1/gm/config"
	appleLookupHost         = "mensura.cdn-apple.com"
	cloudflareSpeedTestHost = "https://speed.cloudflare.com"
	speedtestNetServersURL  = "https://www.speedtest.net/api/js/servers?engine=js&limit=10&https_functional=true"
	speedtestNetScheme      = "https"
	speedTestDownloadBytes  = defaultTargetBytes
	speedTestUploadBytes    = defaultTargetBytes

	speedTestExitIPURLs = []string{
		"https://cloudflare.com/cdn-cgi/trace",
		"https://api.ip.sb/cdn-cgi/trace",
	}
	speedTestExitInfoURL = "http://ip-api.com/json/"
)

var errSpeedTestBlocked = errors.New("speed test blocked")

var (
	bufferPool = sync.Pool{
		New: func() any {
			buf := make([]byte, 64*1024)
			return &buf
		},
	}
	uploadPayloadOnce sync.Once
	uploadPayload     []byte
)

func getUploadPayload() []byte {
	uploadPayloadOnce.Do(func() {
		uploadPayload = make([]byte, 64*1024)
		_, _ = rand.Read(uploadPayload)
	})
	return uploadPayload
}

// Service 管理网络测速运行生命周期、历史记录、设置与 SSE 订阅。
type Service struct {
	proxyMgr *nodeproxy.Manager
	store    *Store
	hostname string

	storeMu sync.Mutex

	runMu     sync.Mutex
	cancelFn  context.CancelFunc
	runSeq    uint64
	lastState State

	subMu       sync.Mutex
	subscribers map[uint64]chan State
	subSeq      uint64

	plRunMu     sync.Mutex
	plCancelFn  context.CancelFunc
	plRunSeq    uint64
	plLastState PacketLossState

	plSubMu       sync.Mutex
	plSubscribers map[uint64]chan PacketLossState
	plSubSeq      uint64

	monMu            sync.Mutex
	monCancel        context.CancelFunc
	monDone          chan struct{}
	monRunning       bool
	monLastErr       string
	monActiveProxies []string
	monActiveSent    int
	monActiveLost    int

	monDirectMu    sync.Mutex
	monDirectCache directBaselineResult

	syncMu         sync.Mutex
	webdavCfg      WebDAVConfig
	syncing        bool
	lastAutoSyncAt time.Time
}

// NewService 创建测速服务实例。
func NewService(dataDir string, proxyMgr *nodeproxy.Manager) *Service {
	host, _ := os.Hostname()
	svc := &Service{
		proxyMgr:      proxyMgr,
		store:         NewStore(dataDir),
		hostname:      strings.TrimSpace(host),
		subscribers:   map[uint64]chan State{},
		plSubscribers: map[uint64]chan PacketLossState{},
		lastState: State{
			Provider: ProviderApple,
			Protocol: ProtocolH2,
			Streams:  defaultStreams,
			Duration: 10,
			Phase:    PhaseDone,
		},
		plLastState: PacketLossState{
			Phase:      plPhaseDone,
			Count:      defaultPacketLossCount,
			IntervalMs: defaultPacketLossIntervalMs,
			TimeoutMs:  defaultPacketLossTimeoutMs,
			Packets:    []PacketSample{},
		},
	}
	if monCfg := svc.store.LoadMonitorSettings(); monCfg.Enabled {
		svc.applyMonitorConfig(monCfg)
	}
	return svc
}

// Stop 安全停止测速、手动丢包检测与 24 小时后台监控。
func (s *Service) Stop() {
	s.Cancel()
	s.CancelPacketLoss()
	s.stopMonitor()
}

func (s *Service) PacketLossHistory() []PacketLossRecord {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ListPacketLossHistory()
}

func (s *Service) DeletePacketLossHistory(id string, ts int64) ([]PacketLossRecord, error) {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.DeletePacketLossHistory(id, ts)
}

func (s *Service) ClearPacketLossHistory() error {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ClearPacketLossHistory()
}

func (s *Service) DeleteHistoryByID(id string, ts int64) ([]Record, error) {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.DeleteHistoryByID(id, ts)
}

func (s *Service) Settings() Settings {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.LoadSettings()
}

func (s *Service) UpdateSettings(cfg Settings) (Settings, error) {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.SaveSettings(cfg)
}

func (s *Service) History() []Record {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ListHistory()
}

func (s *Service) DeleteHistory(ts int64) ([]Record, error) {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.DeleteHistory(ts)
}

func (s *Service) ClearHistory() error {
	s.storeMu.Lock()
	defer s.storeMu.Unlock()
	return s.store.ClearHistory()
}

// Status 返回当前最近一次测速状态。
func (s *Service) Status() State {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.lastState
}

// Subscribe 订阅实时测速进度帧。
func (s *Service) Subscribe() (<-chan State, func()) {
	ch := make(chan State, 8)
	s.subMu.Lock()
	s.subSeq++
	id := s.subSeq
	s.subscribers[id] = ch
	s.subMu.Unlock()

	ch <- s.Status()

	return ch, func() {
		s.subMu.Lock()
		if existing, ok := s.subscribers[id]; ok {
			delete(s.subscribers, id)
			close(existing)
		}
		s.subMu.Unlock()
	}
}

func (s *Service) broadcast(st State) {
	s.runMu.Lock()
	s.lastState = st
	s.runMu.Unlock()

	s.subMu.Lock()
	for _, ch := range s.subscribers {
		select {
		case ch <- st:
		default:
			// 丢弃积压旧帧，优先投递最新状态
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- st:
			default:
			}
		}
	}
	s.subMu.Unlock()
}

// Start 异步启动一次测速任务（若已有任务正在运行则自动中止旧任务）。
func (s *Service) Start(params Params) State {
	params = normalizeParams(params)
	ctx, cancel := context.WithCancel(context.Background())

	s.runMu.Lock()
	if s.cancelFn != nil {
		s.cancelFn()
	}
	s.runSeq++
	runID := s.runSeq
	s.cancelFn = cancel
	initial := State{
		RunID:    runID,
		Running:  true,
		Provider: params.Provider,
		Protocol: ProtocolH1,
		Streams:  params.Streams,
		Duration: params.Duration,
		Phase:    PhaseConnecting,
	}
	s.lastState = initial
	s.runMu.Unlock()

	s.broadcast(initial)

	go func() {
		defer cancel()
		tester := s.newTester(runID, params)
		tester.run(ctx, func(st State) {
			s.broadcast(st)
		})
		finalState := tester.snapshot()
		finalState.Running = false
		s.broadcast(finalState)

		if finalState.Error == "" && finalState.Phase == PhaseDone {
			dev := s.EffectiveDeviceName()
			s.storeMu.Lock()
			_, _ = s.store.AppendHistory(Record{
				ID:     generateRecordID("st"),
				Time:   time.Now().UnixMilli(),
				Device: dev,
				Proxy:  params.Proxy,
				Result: finalState,
			})
			s.storeMu.Unlock()
			s.TriggerAutoSyncAsync()
		}

		s.runMu.Lock()
		if s.runSeq == runID {
			s.cancelFn = nil
		}
		s.runMu.Unlock()
	}()

	return initial
}

// Cancel 中止正在运行的测速任务。
func (s *Service) Cancel() bool {
	s.runMu.Lock()
	cancel := s.cancelFn
	s.cancelFn = nil
	s.runMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}

// Probe 仅探测测速服务器与出口 IP 信息，不消耗大流量。
func (s *Service) Probe(ctx context.Context, params Params) State {
	params = normalizeParams(params)
	tester := s.newTester(0, params)
	tester.probeOnly(ctx)
	return tester.snapshot()
}

// Servers 拉取并测延迟排序 Ookla Speedtest 服务器列表。
func (s *Service) Servers(ctx context.Context, proxyName, search string) ([]SpeedtestNetServer, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	tester := s.newTester(0, Params{
		Provider: ProviderSpeedtest,
		Proxy:    proxyName,
	})
	defer tester.release()

	if err := tester.ensureDialer(ctx); err != nil {
		return nil, err
	}
	servers, err := tester.fetchSpeedtestNetServers(ctx, search)
	if err != nil {
		return nil, err
	}
	tester.measureSpeedtestNetServers(ctx, servers)
	slices.SortStableFunc(servers, func(a, b SpeedtestNetServer) int {
		switch {
		case a.Latency == b.Latency:
			return 0
		case a.Latency <= 0:
			return 1
		case b.Latency <= 0:
			return -1
		case a.Latency < b.Latency:
			return -1
		default:
			return 1
		}
	})
	return servers, nil
}

func normalizeParams(params Params) Params {
	switch params.Provider {
	case ProviderCloudflare, ProviderSpeedtest:
	default:
		params.Provider = ProviderApple
	}
	if params.Duration <= 0 {
		params.Duration = 10
	}
	if params.Duration > 30 {
		params.Duration = 30
	}
	if params.Streams <= 0 {
		params.Streams = defaultStreams
	}
	if params.Streams > maxStreams {
		params.Streams = maxStreams
	}
	switch params.Protocol {
	case ProtocolH2, ProtocolH3:
	default:
		params.Protocol = ProtocolH1
	}
	return params
}

type speedTestTarget struct {
	latencyURL  string
	downloadURL string
	uploadURL   string
	server      *ServerInfo
}

type speedSample struct {
	at    time.Duration
	bytes int64
}

type speedTester struct {
	proxyMgr *nodeproxy.Manager
	params   Params
	handle   *nodeproxy.DialerHandle
	dialErr  error
	dialOnce sync.Once

	client  *http.Client
	probe   *http.Client
	latency *http.Client
	load    []*http.Client
	closers []func()

	bytes   atomic.Int64
	mu      sync.RWMutex
	state   State
	prepare func(ctx context.Context, t *speedTester) (*speedTestTarget, error)
}

func (s *Service) newTester(runID uint64, params Params) *speedTester {
	t := &speedTester{
		proxyMgr: s.proxyMgr,
		params:   params,
		state: State{
			RunID:    runID,
			Running:  runID > 0,
			Provider: params.Provider,
			Protocol: ProtocolH1,
			Streams:  params.Streams,
			Duration: params.Duration,
			Phase:    PhaseConnecting,
		},
	}
	switch params.Provider {
	case ProviderCloudflare:
		t.prepare = prepareCloudflare
	case ProviderSpeedtest:
		t.prepare = prepareSpeedtestNet
	default:
		t.prepare = prepareApple
	}
	t.client = t.newH1Client()
	t.probe = t.newH1Client()
	t.latency = t.client
	t.load = []*http.Client{t.client}
	return t
}

func (t *speedTester) ensureDialer(ctx context.Context) error {
	t.dialOnce.Do(func() {
		if t.proxyMgr == nil {
			t.dialErr = errors.New("proxy manager not initialized")
			return
		}
		h, err := t.proxyMgr.ResolveDialer(ctx, t.params.Proxy)
		if err != nil {
			t.dialErr = err
			return
		}
		t.handle = h
		t.update(func(st *State) {
			st.Direct = h.Direct
			st.Outbound = &Outbound{Chains: h.Chains}
		})
	})
	return t.dialErr
}

func (t *speedTester) dial(ctx context.Context, network, address string) (net.Conn, error) {
	if err := t.ensureDialer(ctx); err != nil {
		return nil, err
	}
	return t.handle.Dial(ctx, network, address)
}

func (t *speedTester) newH1Client() *http.Client {
	tlsConfig, _ := ca.GetTLSConfig(ca.Option{})
	tr := &http.Transport{
		DialContext:         t.dial,
		TLSClientConfig:     tlsConfig,
		TLSNextProto:        map[string]func(string, http.TLSConn) http.RoundTripper{},
		MaxIdleConnsPerHost: maxStreams * 2,
		DisableCompression:  true,
		TLSHandshakeTimeout: requestTimeout,
	}
	t.closers = append(t.closers, tr.CloseIdleConnections)
	return &http.Client{Transport: tr}
}

func (t *speedTester) newH2Client() *http.Client {
	tlsConfig, _ := ca.GetTLSConfig(ca.Option{})
	tr := &http.Transport{
		DialContext:         t.dial,
		TLSClientConfig:     tlsConfig,
		ForceAttemptHTTP2:   true,
		DisableCompression:  true,
		TLSHandshakeTimeout: requestTimeout,
	}
	t.closers = append(t.closers, tr.CloseIdleConnections)
	return &http.Client{Transport: tr}
}

func (t *speedTester) setupH2(ctx context.Context, target *speedTestTarget) bool {
	latency := t.newH2Client()
	_, resp, err := t.latencyOnce(ctx, latency, target.latencyURL)
	if err != nil || resp.ProtoMajor != 2 {
		return false
	}
	load := make([]*http.Client, t.params.Streams)
	for i := range load {
		load[i] = t.newH2Client()
	}
	t.latency = latency
	t.probe.CloseIdleConnections()
	t.probe = t.newH2Client()
	t.load = load
	return true
}

func (t *speedTester) newQuicClient() *http.Client {
	tlsConfig, _ := ca.GetTLSConfig(ca.Option{})
	tr := &http3.Transport{
		TLSClientConfig: tlsConfig,
		Dial: func(ctx context.Context, address string, tlsCfg *mtls.Config, cfg *quic.Config) (*quic.Conn, error) {
			if err := t.ensureDialer(ctx); err != nil {
				return nil, err
			}
			if !t.handle.SupportUDP || t.handle.ListenUDP == nil {
				return nil, errors.New("outbound does not support UDP")
			}
			pc, remote, err := t.handle.ListenUDP(ctx, address)
			if err != nil {
				return nil, err
			}
			conn, err := quic.DialEarly(ctx, pc, remote, tlsCfg, cfg)
			if err != nil {
				_ = pc.Close()
				return nil, err
			}
			go func() {
				<-conn.Context().Done()
				_ = pc.Close()
			}()
			return conn, nil
		},
	}
	t.closers = append(t.closers, func() { _ = tr.Close() })
	return &http.Client{Transport: tr}
}

func (t *speedTester) setupQuic(ctx context.Context, target *speedTestTarget) bool {
	if err := t.ensureDialer(ctx); err != nil {
		return false
	}
	if !t.handle.SupportUDP || t.handle.ListenUDP == nil {
		return false
	}
	latency := t.newQuicClient()
	if _, _, err := t.latencyOnce(ctx, latency, target.latencyURL); err != nil {
		return false
	}
	load := make([]*http.Client, t.params.Streams)
	for i := range load {
		load[i] = t.newQuicClient()
	}
	t.latency = latency
	t.probe.CloseIdleConnections()
	t.probe = t.newQuicClient()
	t.load = load
	return true
}

func (t *speedTester) update(fn func(st *State)) {
	t.mu.Lock()
	fn(&t.state)
	t.mu.Unlock()
}

func (t *speedTester) snapshot() State {
	t.mu.RLock()
	defer t.mu.RUnlock()
	st := t.state
	st.Bytes = t.bytes.Load()
	return st
}

func (t *speedTester) setPhase(phase string) {
	t.update(func(st *State) {
		st.Phase = phase
		st.Progress = 0
		st.Speed = 0
	})
}

func (t *speedTester) release() {
	if t.client != nil {
		t.client.CloseIdleConnections()
	}
	if t.probe != nil {
		t.probe.CloseIdleConnections()
	}
	for _, closer := range t.closers {
		closer()
	}
	if t.handle != nil {
		t.handle.Close()
		t.handle = nil
	}
}

func (t *speedTester) probeOnly(ctx context.Context) {
	defer t.release()
	if err := t.ensureDialer(ctx); err != nil {
		t.update(func(st *State) {
			st.Error = t.classify(ctx, err)
			st.ErrorDetail = err.Error()
		})
		return
	}
	if _, err := t.resolveTarget(ctx); err != nil {
		t.update(func(st *State) {
			st.Error = t.classify(ctx, err)
			st.ErrorDetail = err.Error()
		})
		return
	}
	if info := t.fetchExitInfo(ctx); info != nil {
		t.update(func(st *State) {
			st.ExitInfo = info
		})
	}
}

func (t *speedTester) fetchExitInfo(ctx context.Context) json.RawMessage {
	if speedTestExitInfoURL == "" {
		return nil
	}
	infoURL := speedTestExitInfoURL
	if t.params.Lang != "" {
		infoURL += "?lang=" + url.QueryEscape(t.params.Lang)
	}
	fetchCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	resp, body, err := t.fetch(fetchCtx, t.probe, infoURL, 16*1024)
	if err != nil || resp.StatusCode != http.StatusOK {
		return nil
	}
	var info struct {
		Status string `json:"status"`
		Query  string `json:"query"`
	}
	if json.Unmarshal(body, &info) != nil || info.Status == "fail" || info.Query == "" {
		return nil
	}
	return json.RawMessage(body)
}

func (t *speedTester) run(ctx context.Context, push func(State)) {
	defer t.release()

	pushCtx, stopPush := context.WithCancel(ctx)
	pushDone := make(chan struct{})
	go func() {
		defer close(pushDone)
		ticker := time.NewTicker(pushInterval)
		defer ticker.Stop()
		for {
			select {
			case <-pushCtx.Done():
				return
			case <-ticker.C:
				push(t.snapshot())
			}
		}
	}()
	defer func() {
		stopPush()
		<-pushDone
	}()

	errorCode := ""
	errorDetail := ""
	if err := t.execute(ctx); err != nil {
		errorCode = t.classify(ctx, err)
		errorDetail = err.Error()
	}
	t.update(func(st *State) {
		st.Running = false
		st.Speed = 0
		st.Progress = 1
		st.Error = errorCode
		st.ErrorDetail = errorDetail
		if errorCode == "" {
			st.Phase = PhaseDone
			st.ErrorDetail = ""
		}
	})
}

func (t *speedTester) resolveTarget(ctx context.Context) (*speedTestTarget, error) {
	if err := t.ensureDialer(ctx); err != nil {
		return nil, err
	}
	target, err := t.prepare(ctx, t)
	t.update(func(st *State) {
		if target != nil {
			st.Server = target.server
		}
	})
	if ip := t.fetchExitIP(ctx, target); ip != "" {
		t.update(func(st *State) {
			st.ExitIP = ip
		})
	}
	return target, err
}

func (t *speedTester) fetchExitIP(ctx context.Context, target *speedTestTarget) string {
	if target != nil && target.server != nil && target.server.IP != "" {
		return target.server.IP
	}
	if ctx.Err() != nil {
		return ""
	}
	for _, u := range speedTestExitIPURLs {
		fetchCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
		resp, body, err := t.fetch(fetchCtx, t.probe, u, 4096)
		cancel()
		if ctx.Err() != nil {
			return ""
		}
		if err != nil || resp.StatusCode != http.StatusOK {
			continue
		}
		if ip := parseCloudflareTrace(string(body))["ip"]; net.ParseIP(ip) != nil {
			return ip
		}
	}
	return ""
}

func (t *speedTester) execute(ctx context.Context) error {
	target, err := t.resolveTarget(ctx)
	if err != nil {
		return err
	}

	if t.params.Protocol != ProtocolH1 {
		protocol := ProtocolH1
		if t.params.Protocol == ProtocolH3 && t.setupQuic(ctx, target) {
			protocol = ProtocolH3
		} else if ctx.Err() == nil && t.setupH2(ctx, target) {
			protocol = ProtocolH2
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		t.update(func(st *State) {
			st.Protocol = protocol
			st.Fallback = protocol != t.params.Protocol
		})
	}

	t.setPhase(PhaseLatency)
	samples := t.measureLatency(ctx, target, latencyProbeCount, func(done int) {
		t.update(func(st *State) {
			st.Progress = float64(done) / latencyProbeCount
		})
	})
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if len(samples) == 0 {
		return errSpeedTestBlocked
	}
	latency, jitter := latencyStats(samples)
	t.update(func(st *State) {
		st.Latency = latency
		st.Jitter = jitter
	})

	if (t.params.PacketLoss == nil || *t.params.PacketLoss) && t.handle != nil && ctx.Err() == nil {
		t.setPhase(PhasePacketLoss)
		plState := runPacketLossWithHandle(ctx, t.state.RunID, t.handle, PacketLossParams{
			Proxy:      t.params.Proxy,
			Count:      20,
			IntervalMs: 60,
			TimeoutMs:  1000,
			Target:     "auto",
		}, func(pl PacketLossState) {
			t.update(func(st *State) {
				st.Progress = pl.Progress
				if pl.Sent > 0 {
					st.PacketLoss = pl.LossRate
					st.PacketLossSent = pl.Sent
					st.PacketLossLost = pl.Lost
					st.PacketLossMode = pl.Mode
				}
			})
		})
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if plState.Sent > 0 {
			t.update(func(st *State) {
				st.PacketLoss = plState.LossRate
				st.PacketLossSent = plState.Sent
				st.PacketLossLost = plState.Lost
				st.PacketLossMode = plState.Mode
			})
		}
	}

	t.setPhase(PhaseDownload)
	download, downPeak, downloadLoaded := t.measureLoad(ctx, PhaseDownload, target, t.downloadWorker(target.downloadURL))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if download <= 0 {
		return errSpeedTestBlocked
	}
	t.update(func(st *State) {
		st.Download = download
		st.DownloadPeak = downPeak
		st.DownloadLatency = median(downloadLoaded)
	})

	t.setPhase(PhaseUpload)
	upload, upPeak, uploadLoaded := t.measureLoad(ctx, PhaseUpload, target, t.uploadWorker(target.uploadURL))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	loaded := append(append([]float64{}, downloadLoaded...), uploadLoaded...)
	t.update(func(st *State) {
		st.Upload = upload
		if upload <= 0 {
			st.Upload = -1
			st.UploadPeak = 0
		} else {
			st.UploadPeak = upPeak
		}
		st.UploadLatency = median(uploadLoaded)
		if value := median(loaded); value > 0 {
			st.Rpm = int(60000 / value)
		}
	})
	return nil
}

func (t *speedTester) classify(ctx context.Context, err error) string {
	if errors.Is(ctx.Err(), context.Canceled) {
		return ErrCancelled
	}
	if errors.Is(err, nodeproxy.ErrProxyRejected) {
		return ErrRejected
	}
	if errors.Is(err, errSpeedTestBlocked) {
		return ErrBlocked
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return ErrTimeout
	}
	lower := strings.ToLower(err.Error())
	if strings.Contains(lower, "timeout") || strings.Contains(lower, "no recent network activity") {
		return ErrTimeout
	}
	return ErrUnavailable
}

func (t *speedTester) fetch(ctx context.Context, client *http.Client, targetURL string, limit int64) (*http.Response, []byte, error) {
	reqCtx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit))
	t.bytes.Add(int64(len(body)))
	return resp, body, err
}

func prepareCloudflare(ctx context.Context, t *speedTester) (*speedTestTarget, error) {
	resp, body, err := t.fetch(ctx, t.client, cloudflareSpeedTestHost+"/cdn-cgi/trace", 4096)
	if err != nil {
		return nil, err
	}
	trace := parseCloudflareTrace(string(body))
	if resp.StatusCode != http.StatusOK || resp.Header.Get("cf-ray") == "" || trace["ip"] == "" {
		return nil, errSpeedTestBlocked
	}
	colo := strings.ToUpper(trace["colo"])
	return &speedTestTarget{
		latencyURL:  cloudflareSpeedTestHost + "/__down?bytes=0",
		downloadURL: cloudflareSpeedTestHost + "/__down?bytes=" + strconv.Itoa(speedTestDownloadBytes),
		uploadURL:   cloudflareSpeedTestHost + "/__up",
		server: &ServerInfo{
			IP:      trace["ip"],
			Country: cloudflareColoCountry[colo],
			Colo:    colo,
			Host:    "speed.cloudflare.com",
		},
	}, nil
}

func parseCloudflareTrace(body string) map[string]string {
	result := make(map[string]string, 16)
	rem := body
	for len(rem) > 0 {
		var line string
		line, rem, _ = strings.Cut(rem, "\n")
		key, value, ok := strings.Cut(strings.TrimSpace(line), "=")
		if ok {
			result[key] = value
		}
	}
	return result
}

func prepareApple(ctx context.Context, t *speedTester) (*speedTestTarget, error) {
	resp, body, err := t.fetch(ctx, t.client, appleSpeedTestConfigURL, 64*1024)
	if err != nil {
		return nil, err
	}
	var config struct {
		TestEndpoint string `json:"test_endpoint"`
		Urls         struct {
			Small  string `json:"small_https_download_url"`
			Large  string `json:"large_https_download_url"`
			Upload string `json:"https_upload_url"`
		} `json:"urls"`
	}
	if resp.StatusCode != http.StatusOK || json.Unmarshal(body, &config) != nil || config.Urls.Large == "" || config.Urls.Upload == "" {
		return nil, errSpeedTestBlocked
	}
	latencyURL := config.Urls.Small
	if latencyURL == "" {
		latencyURL = config.Urls.Large
	}
	country, colo := parseAppleEndpoint(config.TestEndpoint)
	var serverIP string
	if appleLookupHost != "" {
		if addrs, err := net.LookupIP(appleLookupHost); err == nil {
			for _, addr := range addrs {
				if ipv4 := addr.To4(); ipv4 != nil && !ipv4.IsPrivate() && !ipv4.IsLoopback() && !(ipv4[0] == 198 && (ipv4[1] == 18 || ipv4[1] == 19)) {
					serverIP = ipv4.String()
					break
				}
			}
		}
	}
	return &speedTestTarget{
		latencyURL:  latencyURL,
		downloadURL: config.Urls.Large,
		uploadURL:   config.Urls.Upload,
		server: &ServerInfo{
			IP:      serverIP,
			Country: country,
			Colo:    colo,
			Host:    config.TestEndpoint,
		},
	}, nil
}

func parseAppleEndpoint(host string) (string, string) {
	label, _, _ := strings.Cut(host, "-")
	if len(label) < 5 {
		return "", ""
	}
	for _, r := range label[:5] {
		if r < 'a' || r > 'z' {
			return "", ""
		}
	}
	return strings.ToUpper(label[:2]), strings.ToUpper(label[2:5])
}

func prepareSpeedtestNet(ctx context.Context, t *speedTester) (*speedTestTarget, error) {
	if server := t.params.Server; server != nil && server.Host != "" {
		_, resp, err := t.latencyOnce(ctx, t.client, speedtestNetScheme+"://"+server.Host+"/latency.txt")
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusOK {
			return nil, errSpeedTestBlocked
		}
		return speedtestNetTarget(*server), nil
	}
	target, err := prepareSpeedtestNetOnce(ctx, t)
	if err == nil || ctx.Err() != nil {
		return target, err
	}
	return prepareSpeedtestNetOnce(ctx, t)
}

func prepareSpeedtestNetOnce(ctx context.Context, t *speedTester) (*speedTestTarget, error) {
	servers, err := t.fetchSpeedtestNetServers(ctx, "")
	if err != nil {
		return nil, err
	}
	server, ok := t.pickSpeedtestNetServer(ctx, servers)
	if !ok {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errSpeedTestBlocked
	}
	return speedtestNetTarget(server), nil
}

func speedtestNetTarget(server SpeedtestNetServer) *speedTestTarget {
	base := speedtestNetScheme + "://" + server.Host
	return &speedTestTarget{
		latencyURL:  base + "/latency.txt",
		downloadURL: base + "/download?size=" + strconv.Itoa(speedTestDownloadBytes),
		uploadURL:   base + "/upload",
		server: &ServerInfo{
			Country: strings.ToUpper(server.Cc),
			City:    server.Name,
			Host:    server.Host,
			Sponsor: server.Sponsor,
		},
	}
}

func (t *speedTester) fetchSpeedtestNetServers(ctx context.Context, search string) ([]SpeedtestNetServer, error) {
	listURL := speedtestNetServersURL
	if search = strings.TrimSpace(search); search != "" {
		listURL += "&search=" + url.QueryEscape(search)
	}
	resp, body, err := t.fetch(ctx, t.client, listURL, 256*1024)
	if err != nil {
		return nil, err
	}
	var servers []SpeedtestNetServer
	if resp.StatusCode != http.StatusOK || json.Unmarshal(body, &servers) != nil {
		return nil, errSpeedTestBlocked
	}
	servers = slices.DeleteFunc(servers, func(srv SpeedtestNetServer) bool {
		return srv.Host == ""
	})
	if len(servers) == 0 && search == "" {
		return nil, errSpeedTestBlocked
	}
	return servers, nil
}

func (t *speedTester) measureSpeedtestNetServers(ctx context.Context, servers []SpeedtestNetServer) {
	var wg sync.WaitGroup
	for i := range servers {
		servers[i].Latency = 0
		wg.Add(1)
		go func(srv *SpeedtestNetServer) {
			defer wg.Done()
			rtt, resp, err := t.latencyOnce(ctx, t.client, speedtestNetScheme+"://"+srv.Host+"/latency.txt")
			if err == nil && resp.StatusCode == http.StatusOK {
				srv.Latency = math.Max(rtt, 0.001)
			}
		}(&servers[i])
	}
	wg.Wait()
}

func (t *speedTester) pickSpeedtestNetServer(ctx context.Context, servers []SpeedtestNetServer) (SpeedtestNetServer, bool) {
	t.measureSpeedtestNetServers(ctx, servers)
	best := -1
	for i, srv := range servers {
		if srv.Latency > 0 && (best < 0 || srv.Latency < servers[best].Latency) {
			best = i
		}
	}
	if best < 0 {
		return SpeedtestNetServer{}, false
	}
	return servers[best], true
}

func (t *speedTester) latencyOnce(ctx context.Context, client *http.Client, targetURL string) (float64, *http.Response, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var wrote, first time.Time
	trace := &httptrace.ClientTrace{
		WroteRequest:         func(httptrace.WroteRequestInfo) { wrote = time.Now() },
		GotFirstResponseByte: func() { first = time.Now() },
	}
	req, err := http.NewRequestWithContext(httptrace.WithClientTrace(reqCtx, trace), http.MethodGet, targetURL, nil)
	if err != nil {
		return 0, nil, err
	}
	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	headers := time.Now()
	n, _ := io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	t.bytes.Add(n)
	if wrote.IsZero() {
		wrote = start
	}
	if first.IsZero() {
		first = headers
	}
	rtt := float64(first.Sub(wrote).Microseconds())/1000 - parseServerTiming(resp.Header.Get("server-timing"))
	if rtt <= 0 {
		rtt = float64(first.Sub(wrote).Microseconds()) / 1000
	}
	return rtt, resp, nil
}

func parseServerTiming(header string) float64 {
	rem := header
	for len(rem) > 0 {
		var part string
		part, rem, _ = strings.Cut(rem, ";")
		key, value, ok := strings.Cut(strings.TrimSpace(part), "=")
		if ok && key == "dur" {
			if dur, err := strconv.ParseFloat(value, 64); err == nil {
				return dur
			}
		}
	}
	return 0
}

func (t *speedTester) measureLatency(ctx context.Context, target *speedTestTarget, count int, progress func(int)) []float64 {
	samples := make([]float64, 0, count)
	for i := range count {
		if ctx.Err() != nil {
			break
		}
		rtt, resp, err := t.latencyOnce(ctx, t.latency, target.latencyURL)
		if err == nil {
			samples = append(samples, rtt)
			if city := resp.Header.Get("cf-meta-city"); city != "" && target.server != nil && target.server.City == "" {
				srvCopy := *target.server
				srvCopy.City = city
				target.server = &srvCopy
				t.update(func(st *State) {
					st.Server = &srvCopy
				})
			}
		}
		progress(i + 1)
	}
	return samples
}

func (t *speedTester) downloadWorker(targetURL string) func(context.Context, *http.Client, *atomic.Int64) error {
	return func(ctx context.Context, client *http.Client, counter *atomic.Int64) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer func() { _ = resp.Body.Close() }()
		if resp.StatusCode != http.StatusOK {
			return errSpeedTestBlocked
		}
		bufPtr := bufferPool.Get().(*[]byte)
		defer bufferPool.Put(bufPtr)
		c := &byteCounter{counter: counter, total: &t.bytes}
		_, err = io.CopyBuffer(c, resp.Body, *bufPtr)
		return err
	}
}

func (t *speedTester) uploadWorker(targetURL string) func(context.Context, *http.Client, *atomic.Int64) error {
	payload := getUploadPayload()
	return func(ctx context.Context, client *http.Client, counter *atomic.Int64) error {
		body := &uploadReader{
			payload:   payload,
			remaining: int64(speedTestUploadBytes),
			counter:   counter,
			total:     &t.bytes,
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, body)
		if err != nil {
			return err
		}
		req.ContentLength = int64(speedTestUploadBytes)
		req.Header.Set("Content-Type", "application/octet-stream")
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode >= http.StatusBadRequest {
			return errSpeedTestBlocked
		}
		return nil
	}
}

func (t *speedTester) measureLoad(ctx context.Context, phase string, target *speedTestTarget, worker func(context.Context, *http.Client, *atomic.Int64) error) (float64, float64, []float64) {
	_, _, _ = t.latencyOnce(ctx, t.probe, target.latencyURL)
	duration := time.Duration(t.params.Duration) * time.Second
	loadCtx, cancel := context.WithTimeout(ctx, duration)
	defer cancel()

	counter := &atomic.Int64{}
	var wg sync.WaitGroup
	var failures atomic.Int32
	for i := 0; i < t.params.Streams; i++ {
		client := t.load[i%len(t.load)]
		wg.Add(1)
		go func() {
			defer wg.Done()
			for loadCtx.Err() == nil {
				if err := worker(loadCtx, client, counter); err != nil && loadCtx.Err() == nil {
					if failures.Add(1) > int32(t.params.Streams*3) {
						return
					}
					time.Sleep(200 * time.Millisecond)
				}
			}
		}()
	}

	var loadedMu sync.Mutex
	loaded := make([]float64, 0, int(duration/loadedInterval)+4)
	wg.Add(1)
	go func() {
		defer wg.Done()
		ticker := time.NewTicker(loadedInterval)
		defer ticker.Stop()
		for {
			select {
			case <-loadCtx.Done():
				return
			case <-ticker.C:
				if rtt, _, err := t.latencyOnce(loadCtx, t.probe, target.latencyURL); err == nil {
					loadedMu.Lock()
					loaded = append(loaded, rtt)
					loadedMu.Unlock()
				}
			}
		}
	}()

	start := time.Now()
	samples := make([]speedSample, 0, int(duration/sampleInterval)+4)
	samples = append(samples, speedSample{at: 0, bytes: 0})
	var peak, anyPeak float64
	ticker := time.NewTicker(sampleInterval)
sampling:
	for {
		select {
		case <-loadCtx.Done():
			break sampling
		case <-ticker.C:
			sample := speedSample{at: time.Since(start), bytes: counter.Load()}
			samples = append(samples, sample)
			speed := windowSpeed(samples, time.Second)
			if speed > anyPeak {
				anyPeak = speed
			}
			if sample.at >= 400*time.Millisecond && speed > peak {
				peak = speed
			}
			progress := float64(sample.at) / float64(duration)
			if progress > 1 {
				progress = 1
			}
			curPeak := peak
			t.update(func(st *State) {
				st.Speed = speed
				st.Progress = progress
				if phase == PhaseDownload && curPeak > st.DownloadPeak {
					st.DownloadPeak = curPeak
				} else if phase == PhaseUpload && curPeak > st.UploadPeak {
					st.UploadPeak = curPeak
				}
			})
		}
	}
	ticker.Stop()
	samples = append(samples, speedSample{at: time.Since(start), bytes: counter.Load()})
	cancel()
	wg.Wait()

	loadedMu.Lock()
	loadedCopy := append([]float64(nil), loaded...)
	loadedMu.Unlock()
	stable := stableSpeed(samples)
	if peak <= 0 {
		peak = anyPeak
	}
	if stable > peak {
		peak = stable
	}
	return stable, peak, loadedCopy
}

type byteCounter struct {
	counter *atomic.Int64
	total   *atomic.Int64
}

func (c *byteCounter) Write(p []byte) (int, error) {
	c.counter.Add(int64(len(p)))
	c.total.Add(int64(len(p)))
	return len(p), nil
}

type uploadReader struct {
	payload   []byte
	offset    int
	remaining int64
	counter   *atomic.Int64
	total     *atomic.Int64
}

func (r *uploadReader) Read(p []byte) (int, error) {
	if r.remaining <= 0 {
		return 0, io.EOF
	}
	toRead := len(p)
	if int64(toRead) > r.remaining {
		toRead = int(r.remaining)
	}
	n := 0
	for n < toRead {
		chunk := copy(p[n:toRead], r.payload[r.offset:])
		r.offset += chunk
		if r.offset >= len(r.payload) {
			r.offset = 0
		}
		n += chunk
	}
	r.remaining -= int64(n)
	r.counter.Add(int64(n))
	r.total.Add(int64(n))
	return n, nil
}

func (r *uploadReader) Close() error {
	return nil
}

func windowSpeed(samples []speedSample, window time.Duration) float64 {
	if len(samples) < 2 {
		return 0
	}
	last := samples[len(samples)-1]
	first := samples[0]
	for i := len(samples) - 2; i >= 0; i-- {
		first = samples[i]
		if last.at-samples[i].at >= window {
			break
		}
	}
	elapsed := (last.at - first.at).Seconds()
	if elapsed <= 0 {
		return 0
	}
	return float64(last.bytes-first.bytes) * 8 / elapsed
}

func stableSpeed(samples []speedSample) float64 {
	if len(samples) < 2 {
		return 0
	}
	last := samples[len(samples)-1]
	cut := time.Duration(float64(last.at) * rampUpRatio)
	first := samples[0]
	for _, sample := range samples {
		if sample.at >= cut {
			first = sample
			break
		}
	}
	elapsed := (last.at - first.at).Seconds()
	if elapsed <= 0 {
		return 0
	}
	return float64(last.bytes-first.bytes) * 8 / elapsed
}

func median(values []float64) float64 {
	n := len(values)
	if n == 0 {
		return 0
	}
	if n == 1 {
		return values[0]
	}
	if n == 2 {
		return (values[0] + values[1]) / 2
	}
	sorted := append([]float64(nil), values...)
	slices.Sort(sorted)
	mid := n / 2
	if n%2 == 0 {
		return (sorted[mid-1] + sorted[mid]) / 2
	}
	return sorted[mid]
}

func latencyStats(samples []float64) (float64, float64) {
	if len(samples) < 2 {
		return median(samples), 0
	}
	var total float64
	for i := 1; i < len(samples); i++ {
		diff := samples[i] - samples[i-1]
		if diff < 0 {
			diff = -diff
		}
		total += diff
	}
	return median(samples), total / float64(len(samples)-1)
}
