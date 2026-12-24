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
	Time   int64  `json:"time"`
	Proxy  string `json:"proxy"`
	Result State  `json:"result"`
}
