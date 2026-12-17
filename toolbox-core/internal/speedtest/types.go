package speedtest

import "encoding/json"

const (
	ProviderApple      = "apple"
	ProviderCloudflare = "cloudflare"
	ProviderSpeedtest  = "speedtest"

	PhaseConnecting = "connecting"
	PhaseLatency    = "latency"
	PhaseDownload   = "download"
	PhaseUpload     = "upload"
	PhaseDone       = "done"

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
	UseSystemDNS bool                `json:"use-system-dns"`
	Server       *SpeedtestNetServer `json:"server,omitempty"`
}

// DefaultSettings 返回与 Bettbox 一致的默认测速配置。
func DefaultSettings() Settings {
	return Settings{
		Provider:     ProviderApple,
		Protocol:     ProtocolH2,
		Duration:     10,
		MultiThread:  true,
		UseSystemDNS: false,
	}
}

// Record 表示一条持久化保存的历史测速记录。
type Record struct {
	Time   int64  `json:"time"`
	Proxy  string `json:"proxy"`
	Result State  `json:"result"`
}
