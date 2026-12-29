package speedtest

import "encoding/json"

const (
	ProviderApple      = "apple"
	ProviderCloudflare = "cloudflare"
	ProviderSpeedtest  = "speedtest"

	PhaseConnecting = "connecting"
	PhaseLatency    = "latency"
	PhasePacketLoss = "packetloss"
	PhaseDownload   = "download"
	PhaseUpload     = "upload"
	PhaseDone       = "done"

	PacketLossModeUDP  = "udp"
	PacketLossModeHTTP = "http"

	PacketStatusPending = "pending"
	PacketStatusOK      = "ok"
	PacketStatusLost    = "lost"
	PacketStatusOOO     = "ooo"

	GradeExcellent = "excellent"
	GradeGood      = "good"
	GradeFair      = "fair"
	GradePoor      = "poor"

	MonitorModePeriodic   = "periodic"
	MonitorModeContinuous = "continuous"

	MonitorProbeAuto = "auto"
	MonitorProbeHTTP = "http"

	ProtocolH1 = "h1"
	ProtocolH2 = "h2"
	ProtocolH3 = "h3"

	ErrRejected    = "rejected"
	ErrBlocked     = "blocked"
	ErrUnavailable = "unavailable"
	ErrTimeout     = "timeout"
	ErrCancelled   = "cancelled"
)

// SpeedtestNetServer 表示 Ookla Speedtest 测速服务器条目。
type SpeedtestNetServer struct {
	Host    string  `json:"host"`
	Name    string  `json:"name"`
	Cc      string  `json:"cc"`
	Sponsor string  `json:"sponsor"`
	Latency float64 `json:"latency"`
}

// Params 表示启动测速时的配置参数。
type Params struct {
	Provider     string              `json:"provider"`
	Lang         string              `json:"lang"`
	Proxy        string              `json:"proxy"`
	Duration     int                 `json:"duration"`
	Protocol     string              `json:"protocol"`
	Streams      int                 `json:"streams"`
	UseSystemDNS bool                `json:"use-system-dns"`
	PacketLoss   *bool               `json:"packet_loss,omitempty"`
	Server       *SpeedtestNetServer `json:"server"`
}

// Outbound 表示测速使用的出站链信息。
type Outbound struct {
	Chains      []string `json:"chains"`
	Rule        string   `json:"rule"`
	RulePayload string   `json:"rule-payload"`
}

// ServerInfo 表示本次测速命中的节点服务器详情。
type ServerInfo struct {
	IP      string `json:"ip"`
	Country string `json:"country"`
	City    string `json:"city"`
	Colo    string `json:"colo"`
	Host    string `json:"host"`
	Sponsor string `json:"sponsor"`
}

// State 表示单次测速的实时进度与最终结果。
type State struct {
	RunID           uint64          `json:"run_id"`
	Running         bool            `json:"running"`
	Provider        string          `json:"provider"`
	Protocol        string          `json:"protocol"`
	Fallback        bool            `json:"fallback"`
	ExitIP          string          `json:"exit-ip"`
	ExitInfo        json.RawMessage `json:"exit-info,omitempty"`
	Streams         int             `json:"streams"`
	Duration        int             `json:"duration"`
	Phase           string          `json:"phase"`
	Progress        float64         `json:"progress"`
	Speed           float64         `json:"speed"`
	Direct          bool            `json:"direct"`
	Outbound        *Outbound       `json:"outbound,omitempty"`
	Server          *ServerInfo     `json:"server,omitempty"`
	Latency         float64         `json:"latency"`
	Jitter          float64         `json:"jitter"`
	PacketLoss      float64         `json:"packet-loss"`
	PacketLossSent  int             `json:"packet-loss-sent,omitempty"`
	PacketLossLost  int             `json:"packet-loss-lost,omitempty"`
	PacketLossMode  string          `json:"packet-loss-mode,omitempty"`
	Download        float64         `json:"download"`
	Upload          float64         `json:"upload"`
	DownloadPeak    float64         `json:"download-peak"`
	UploadPeak      float64         `json:"upload-peak"`
	DownloadLatency float64         `json:"download-latency"`
	UploadLatency   float64         `json:"upload-latency"`
	Rpm             int             `json:"rpm"`
	Bytes           int64           `json:"bytes"`
	Error           string          `json:"error"`
	ErrorDetail     string          `json:"error_detail,omitempty"`
}

// Settings 表示持久化保存的测速偏好设置。
type Settings struct {
	Provider     string              `json:"provider"`
	Protocol     string              `json:"protocol"`
	Duration     int                 `json:"duration"`
	MultiThread  bool                `json:"multi_thread"`
	PacketLoss   *bool               `json:"packet_loss,omitempty"`
	UseSystemDNS bool                `json:"use-system-dns"`
	DeviceName   string              `json:"device_name,omitempty"`
	AutoSync     bool                `json:"auto_sync"`
	Server       *SpeedtestNetServer `json:"server,omitempty"`
}

func boolPtr(v bool) *bool {
	return &v
}

// DefaultSettings 返回与 Bettbox 一致的默认测速配置。
func DefaultSettings() Settings {
	return Settings{
		Provider:     ProviderApple,
		Protocol:     ProtocolH2,
		Duration:     10,
		MultiThread:  true,
		PacketLoss:   boolPtr(true),
		UseSystemDNS: false,
	}
}

// PacketLossParams 表示独立丢包检测的参数。
type PacketLossParams struct {
	Proxy      string `json:"proxy"`
	Count      int    `json:"count"`
	IntervalMs int    `json:"interval_ms"`
	TimeoutMs  int    `json:"timeout_ms"`
	Target     string `json:"target"`
	ProbeMode  string `json:"probe_mode,omitempty"` // "" / "auto" / "http"
	HTTPURL    string `json:"http_url,omitempty"`   // HTTP/HTTPS 端到端探测预设名或自定义 URL
}

// PacketSample 表示单个探测包的发送状态与 RTT。
type PacketSample struct {
	Seq    int     `json:"seq"`
	Status string  `json:"status"`
	RTT    float64 `json:"rtt"`
}

// PacketLossState 表示单次丢包检测的实时进度与最终统计结果。
type PacketLossState struct {
	RunID          uint64         `json:"run_id"`
	Running        bool           `json:"running"`
	Phase          string         `json:"phase"`
	Progress       float64        `json:"progress"`
	Direct         bool           `json:"direct"`
	Outbound       *Outbound      `json:"outbound,omitempty"`
	Mode           string         `json:"mode"`
	Fallback       bool           `json:"fallback"`
	FallbackReason string         `json:"fallback_reason,omitempty"`
	Target         string         `json:"target"`
	TargetLabel    string         `json:"target_label,omitempty"`
	MappedAddr     string         `json:"mapped_addr,omitempty"`
	Count          int            `json:"count"`
	IntervalMs     int            `json:"interval_ms"`
	TimeoutMs      int            `json:"timeout_ms"`
	Sent           int            `json:"sent"`
	Received       int            `json:"received"`
	Lost           int            `json:"lost"`
	OutOfOrder     int            `json:"out_of_order"`
	Duplicate      int            `json:"duplicate"`
	LossRate       float64        `json:"loss_rate"`
	MinRTT         float64        `json:"min_rtt"`
	AvgRTT         float64        `json:"avg_rtt"`
	MaxRTT         float64        `json:"max_rtt"`
	P95RTT         float64        `json:"p95_rtt"`
	Jitter         float64        `json:"jitter"`
	Grade          string         `json:"grade,omitempty"`
	Packets        []PacketSample `json:"packets"`
	Error          string         `json:"error"`
	ErrorDetail    string         `json:"error_detail,omitempty"`
}

// Record 表示一条持久化保存的历史测速记录。
type Record struct {
	ID     string `json:"id,omitempty"`
	Time   int64  `json:"time"`
	Device string `json:"device,omitempty"`
	Proxy  string `json:"proxy"`
	Result State  `json:"result"`
}

// PacketLossRecord 表示一条持久化保存的手动丢包检测历史记录。
type PacketLossRecord struct {
	ID     string          `json:"id,omitempty"`
	Time   int64           `json:"time"`
	Device string          `json:"device,omitempty"`
	Proxy  string          `json:"proxy"`
	Result PacketLossState `json:"result"`
}

// MonitorSettings 表示 24 小时丢包监控配置。
type MonitorSettings struct {
	Enabled         bool     `json:"enabled"`
	Mode            string   `json:"mode"`              // "periodic" | "continuous"
	IntervalMinutes int      `json:"interval_minutes"`  // 定时模式：1 / 5 / 10 / 15
	ContinuousSec   int      `json:"continuous_sec"`    // 连续模式：2 / 3 / 5 秒
	BucketMinutes   int      `json:"bucket_minutes"`    // 连续模式聚合桶分钟数（默认 5）
	Proxy           string   `json:"proxy"`             // "" 跟随默认策略组，或单选时的节点/策略组（向下兼容）
	Proxies         []string `json:"proxies,omitempty"` // 多选监控目标列表（为空时回退 Proxy 或默认策略组）
	Target          string   `json:"target"`                   // UDP STUN 目标："auto" / "cloudflare" / "google" / "miwifi"
	ProbeProtocol   string   `json:"probe_protocol,omitempty"` // "auto" (UDP STUN 优先) | "http" (HTTPS 国外网站端到端)
	HTTPTarget      string   `json:"http_target,omitempty"`    // "google" / "youtube" / "github" / "openai" / "cloudflare" / 自定义 URL
	CompareDirect   bool     `json:"compare_direct"`           // 是否同时做国内直连对照
	BurstVerify     bool     `json:"burst_verify"`             // 丢包升高时是否立即补测复核
	AlertThreshold  float64  `json:"alert_threshold"`          // 异常阈值百分比（默认 2.0%）
	RetentionDays   int      `json:"retention_days"`           // 样本保留天数（默认 7 天）
}

// DefaultMonitorSettings 返回默认 24 小时丢包监控配置（默认关闭，用户手动开启）。
func DefaultMonitorSettings() MonitorSettings {
	return MonitorSettings{
		Enabled:         false,
		Mode:            MonitorModePeriodic,
		IntervalMinutes: 5,
		ContinuousSec:   3,
		BucketMinutes:   5,
		Proxy:           "",
		Target:          "auto",
		ProbeProtocol:   MonitorProbeAuto,
		HTTPTarget:      "google",
		CompareDirect:   false,
		BurstVerify:     true,
		AlertThreshold:  2.0,
		RetentionDays:   7,
	}
}

// MonitorSample 表示一个 24 小时丢包监控采样点或聚合桶。
type MonitorSample struct {
	ID             string  `json:"id,omitempty"`
	Time           int64   `json:"time"`
	Device         string  `json:"device,omitempty"`
	Proxy          string  `json:"proxy"`
	Mode           string  `json:"mode"`       // "periodic" | "continuous"
	ProbeMode      string  `json:"probe_mode"` // "udp" | "http"
	Target         string  `json:"target"`
	Sent           int     `json:"sent"`
	Received       int     `json:"received"`
	Lost           int     `json:"lost"`
	OutOfOrder     int     `json:"out_of_order"`
	LossRate       float64 `json:"loss_rate"`
	AvgRTT         float64 `json:"avg_rtt"`
	P95RTT         float64 `json:"p95_rtt"`
	Jitter         float64 `json:"jitter"`
	BurstVerified   bool    `json:"burst_verified,omitempty"`
	HasDirect       bool    `json:"has_direct,omitempty"`
	DirectLossRate  float64 `json:"direct_loss_rate,omitempty"`
	DirectAvgRTT    float64 `json:"direct_avg_rtt,omitempty"`
	DirectTarget    string  `json:"direct_target,omitempty"`
	DirectProbeMode string  `json:"direct_probe_mode,omitempty"`
}

// MonitorStatus 表示 24 小时丢包监控运行状态。
type MonitorStatus struct {
	Running              bool            `json:"running"`
	Settings             MonitorSettings `json:"settings"`
	LastSample           *MonitorSample  `json:"last_sample,omitempty"`
	SampleCount          int             `json:"sample_count"`
	ActiveProxies        []string        `json:"active_proxies,omitempty"`
	ActiveBucketSent     int             `json:"active_bucket_sent"`
	ActiveBucketLost     int             `json:"active_bucket_lost"`
	ActiveBucketLossRate float64         `json:"active_bucket_loss_rate"`
	LastError            string          `json:"last_error,omitempty"`
}

// MonitorQueryResult 表示按时间范围/设备/节点筛选后的监控统计结果。
type MonitorQueryResult struct {
	Samples           []MonitorSample `json:"samples"`
	Devices           []string        `json:"devices"`
	Proxies           []string        `json:"proxies"`
	AvgLossRate       float64         `json:"avg_loss_rate"`
	PeakLossRate      float64         `json:"peak_loss_rate"`
	PeakTime          int64           `json:"peak_time,omitempty"`
	AlertCount        int             `json:"alert_count"`
	AvgRTT            float64         `json:"avg_rtt"`
	AvgP95RTT         float64         `json:"avg_p95_rtt,omitempty"`
	DirectAvgLossRate float64         `json:"direct_avg_loss_rate"`
	DirectAvgRTT      float64         `json:"direct_avg_rtt,omitempty"`
	HasDirect         bool            `json:"has_direct"`
}

// WebDAVConfig 保存从 Tauri 主进程内存中同步来的已解密 WebDAV 凭证（仅驻留内存，不落盘）。
type WebDAVConfig struct {
	URL      string `json:"url"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// SyncMeta 持久化保存上次同步状态元数据。
type SyncMeta struct {
	LastSyncTime  int64  `json:"last_sync_time"`
	LastSyncError string `json:"last_sync_error,omitempty"`
}

// SyncStatus 返回前端展示用的 WebDAV 同步状态（绝不返回密码）。
type SyncStatus struct {
	Configured      bool   `json:"configured"`
	URLPreview      string `json:"url_preview,omitempty"`
	DeviceName      string `json:"device_name"`
	Hostname        string `json:"hostname"`
	AutoSync        bool   `json:"auto_sync"`
	Syncing         bool   `json:"syncing"`
	LastSyncTime    int64  `json:"last_sync_time"`
	LastSyncError   string `json:"last_sync_error,omitempty"`
	SpeedTestCount  int    `json:"speedtest_count"`
	PacketLossCount int    `json:"packetloss_count"`
	MonitorCount    int    `json:"monitor_count"`
}

// SyncResult 返回单次 WebDAV 双向合并同步的结果。
type SyncResult struct {
	OK              bool   `json:"ok"`
	SyncedAt        int64  `json:"synced_at"`
	SpeedTestCount  int    `json:"speedtest_count"`
	PacketLossCount int    `json:"packetloss_count"`
	MonitorCount    int    `json:"monitor_count"`
	RemoteFound     bool   `json:"remote_found"`
	Error           string `json:"error,omitempty"`
}
