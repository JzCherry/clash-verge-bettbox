package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"verge-toolbox/internal/clashapi"
	"verge-toolbox/internal/connectivity"
	"verge-toolbox/internal/icons"
	"verge-toolbox/internal/iprisk"
	"verge-toolbox/internal/nodeproxy"
	"verge-toolbox/internal/server"
	"verge-toolbox/internal/speedtest"
	"verge-toolbox/internal/traffic"
)

var version = "0.4.0"

func main() {
	var (
		token           = flag.String("token", "", "auth token required by HTTP API")
		dataDir         = flag.String("data-dir", "", "persistent data directory")
		clashAPI        = flag.String("clash-api", "http://127.0.0.1:9097", "mihomo external controller URL")
		clashSecret     = flag.String("clash-secret", "", "mihomo external controller secret")
		clashServiceIPC = flag.String("clash-service-ipc", "", "mihomo service mode IPC path (named pipe / unix socket)")
		clashSidecarIPC = flag.String("clash-sidecar-ipc", "", "mihomo sidecar mode IPC path (named pipe / unix socket)")
		configPath      = flag.String("config-path", "", "path to runtime clash-verge.yaml")
		profile         = flag.String("profile", "", "currently active profile name")
		parentPID       = flag.Int("parent-pid", 0, "optional parent process PID to watch")
	)
	flag.Parse()

	resolvedDataDir := *dataDir
	if resolvedDataDir == "" {
		if cfgDir, err := os.UserConfigDir(); err == nil {
			resolvedDataDir = filepath.Join(cfgDir, "verge-toolbox")
		} else {
			resolvedDataDir = filepath.Join(".", "data")
		}
	}
	if err := os.MkdirAll(resolvedDataDir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "failed to create data dir %s: %v\n", resolvedDataDir, err)
		os.Exit(1)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to bind 127.0.0.1:0: %v\n", err)
		os.Exit(1)
	}
	port := listener.Addr().(*net.TCPAddr).Port

	apiClient := clashapi.NewClient(*clashAPI, *clashSecret, *clashServiceIPC, *clashSidecarIPC)

	collector := traffic.NewCollector(resolvedDataDir, *profile)
	watcher := traffic.NewWatcherWithClient(collector, apiClient)
	watcherCtx, cancelWatcher := context.WithCancel(context.Background())
	watcher.Start(watcherCtx)

	proxyMgr := nodeproxy.NewManagerWithClient(apiClient, *configPath)
	proxyMgr.InitNetworkBypass(context.Background())
	speedSvc := speedtest.NewService(resolvedDataDir, proxyMgr)
	ipRiskSvc := iprisk.NewService(resolvedDataDir, proxyMgr)
	connSvc := connectivity.NewService(resolvedDataDir, proxyMgr)
	iconSvc := icons.NewService(resolvedDataDir, proxyMgr)

	flushAll := func() {
		speedSvc.Cancel()
		connSvc.CancelSingle()
		connSvc.CancelBatch()
		cancelWatcher()
		watcher.Stop()
		collector.Stop()
	}

	srv := server.New(server.Config{
		Version:        version,
		Token:          *token,
		DataDir:        resolvedDataDir,
		StartedAt:      time.Now(),
		Traffic:        collector,
		TrafficWatcher: watcher,
		ProxyMgr:       proxyMgr,
		SpeedTest:      speedSvc,
		IPRisk:         ipRiskSvc,
		Connectivity:   connSvc,
		Icons:          iconSvc,
		Initial: server.RuntimeContext{
			Profile:         *profile,
			ClashAPI:        *clashAPI,
			ClashSecret:     *clashSecret,
			ClashServiceIPC: *clashServiceIPC,
			ClashSidecarIPC: *clashSidecarIPC,
			ConfigPath:      *configPath,
		},
		OnFlush: flushAll,
	})

	httpServer := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		if err := httpServer.Serve(listener); err != nil && err != http.ErrServerClosed {
			errCh <- err
		}
	}()

	// 向父进程输出单行 JSON 握手信息（Tauri 胶水层读取此行解析动态端口）
	handshake, _ := json.Marshal(map[string]any{
		"port":    port,
		"pid":     os.Getpid(),
		"version": version,
	})
	fmt.Println(string(handshake))
	_ = os.Stdout.Sync()

	sigCtx, stopSig := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSig()

	parentLostCh := make(chan struct{})
	if *parentPID > 0 {
		go watchParentProcess(*parentPID, parentLostCh)
	}

	select {
	case <-sigCtx.Done():
	case <-parentLostCh:
	case serveErr := <-errCh:
		fmt.Fprintf(os.Stderr, "http server error: %v\n", serveErr)
	}

	flushAll()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
