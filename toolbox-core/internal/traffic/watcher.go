package traffic

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"verge-toolbox/internal/clashapi"
)

// Watcher 负责持续订阅 Mihomo /connections WebSocket 并喂给 Collector。
type Watcher struct {
	collector *Collector
	apiClient *clashapi.Client

	mu      sync.Mutex
	resetCh chan struct{}
	cancel  context.CancelFunc
	wg      sync.WaitGroup
}

// NewWatcher 创建 Watcher 实例（仅配置 HTTP/WS 地址）。
func NewWatcher(collector *Collector, clashAPI, secret string) *Watcher {
	return NewWatcherWithClient(collector, clashapi.NewClient(clashAPI, secret))
}

// NewWatcherWithClient 使用指定 clashapi.Client 创建 Watcher 实例（支持 IPC + HTTP/WS）。
func NewWatcherWithClient(collector *Collector, client *clashapi.Client) *Watcher {
	if client == nil {
		client = clashapi.NewClient("", "")
	}
	w := &Watcher{
		collector: collector,
		apiClient: client,
		resetCh:   make(chan struct{}, 1),
	}
	collector.SetPullOnceFn(w.PullOnce)
	return w
}

// Start 启动后台采集循环。
func (w *Watcher) Start(ctx context.Context) {
	runCtx, cancel := context.WithCancel(ctx)
	w.mu.Lock()
	w.cancel = cancel
	w.mu.Unlock()

	w.wg.Add(1)
	go func() {
		defer w.wg.Done()
		w.loop(runCtx)
	}()
}

// Stop 停止采集循环并等待退出。
func (w *Watcher) Stop() {
	w.mu.Lock()
	cancel := w.cancel
	w.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	w.wg.Wait()
}

// UpdateContext 更新 Clash API 地址、密钥和 Profile，并在地址/密钥变更时触发重连。
func (w *Watcher) UpdateContext(clashAPI, secret, profile string) {
	w.UpdateContextWithIPC(clashAPI, secret, profile, w.apiClient.IPCPaths()...)
}

// UpdateContextWithIPC 更新 Clash API 地址、密钥、Profile 与 IPC 通道路径，并在通道变更时触发重连。
func (w *Watcher) UpdateContextWithIPC(clashAPI, secret, profile string, ipcPaths ...string) {
	w.collector.SetProfile(profile)
	if w.apiClient.UpdateContext(clashAPI, secret, ipcPaths...) {
		select {
		case w.resetCh <- struct{}{}:
		default:
		}
	}
}

// PullOnce 通过 GET /connections 兜底拉取一次连接快照。
func (w *Watcher) PullOnce() {
	ctx, cancel := context.WithTimeout(context.Background(), 1800*time.Millisecond)
	defer cancel()
	var msg ConnectionsMessage
	if err := w.apiClient.GetJSON(ctx, "/connections", &msg); err == nil {
		w.collector.ObserveSnapshot(msg.Connections)
	}
}

func (w *Watcher) loop(ctx context.Context) {
	backoffs := []time.Duration{
		1 * time.Second,
		2 * time.Second,
		5 * time.Second,
		10 * time.Second,
	}
	attempt := 0

	for {
		if ctx.Err() != nil {
			return
		}

		// 如果用户关闭了流量统计，低频休眠等待而不占网络
		if !w.collector.Settings().Enable {
			w.collector.SetWSStatus(false, "")
			select {
			case <-ctx.Done():
				return
			case <-w.resetCh:
			case <-time.After(2 * time.Second):
			}
			continue
		}

		connectedOnce, err := w.consumeStream(ctx)
		if connectedOnce {
			attempt = 0
		}
		if ctx.Err() != nil {
			return
		}

		errMsg := ""
		if err != nil {
			errMsg = err.Error()
		}
		w.collector.SetWSStatus(false, errMsg)

		wait := backoffs[min(attempt, len(backoffs)-1)]
		attempt++
		select {
		case <-ctx.Done():
			return
		case <-w.resetCh:
			attempt = 0
		case <-time.After(wait):
		}
	}
}

func (w *Watcher) consumeStream(ctx context.Context) (bool, error) {
	conn, err := w.apiClient.DialWS(ctx, "/connections")
	if err != nil {
		return false, err
	}
	defer func() { _ = conn.Close() }()

	w.collector.SetWSStatus(true, "")

	// 监听 context 取消或上下文重连信号来主动打断 ReadMessage
	stopCh := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = conn.Close()
		case <-w.resetCh:
			_ = conn.Close()
		case <-stopCh:
		}
	}()
	defer close(stopCh)

	for {
		_ = conn.SetReadDeadline(time.Now().Add(15 * time.Second))
		_, payload, err := conn.ReadMessage()
		if err != nil {
			return true, err
		}
		if !w.collector.Settings().Enable {
			return true, nil
		}
		var msg ConnectionsMessage
		if err := json.Unmarshal(payload, &msg); err != nil {
			continue
		}
		w.collector.ObserveSnapshot(msg.Connections)
	}
}
