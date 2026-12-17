package traffic

import "time"

const (
	statsSubDir        = "traffic_stats"
	dayFileExt         = ".json.gz"
	settingsFileName   = "settings.json"
	dayLayout          = "2006-01-02"
	flushInterval      = 2 * time.Minute
	defaultRetention   = 90
	maxRetentionDays   = 3650
	hostLimit          = 300
	subLimit           = 30
	processLimit       = 150
	nodeLimit          = 150
	profileLimit       = 50
	ruleLimit          = 150
	maxSeriesDays      = 1000
	defaultQueryTop    = 50
)

// Settings 控制流量统计的开关、明细记录及保留天数。
type Settings struct {
	Enable        bool `json:"enable"`
	Detail        bool `json:"detail"`
	RetentionDays int  `json:"retention_days"` // 0 表示永久保留，>0 表示保留天数
}

// DefaultSettings 返回桌面端默认配置（默认开启、记录明细、保留 90 天）。
func DefaultSettings() Settings {
	return Settings{
		Enable:        true,
		Detail:        true,
		RetentionDays: defaultRetention,
	}
}

// Query 表示前端查询流量统计的时间区间与过滤条件。
type Query struct {
	Start string `json:"start"`
	End   string `json:"end"`
	Top   int    `json:"top"`
	Host  string `json:"host"`
}

// StatsItem 表示某维度排行中的单条记录。
type StatsItem struct {
	Name string      `json:"name"`
	Up   int64       `json:"up"`
	Down int64       `json:"down"`
	Hits int64       `json:"hits,omitempty"`
	Path string      `json:"path,omitempty"`
	Subs []StatsItem `json:"subs,omitempty"`
}

// StatsPoint 表示趋势图中的单点（小时或日期）。
type StatsPoint struct {
	Label string `json:"label"`
	Up    int64  `json:"up"`
	Down  int64  `json:"down"`
}

// StatsResult 是返回给前端的完整统计结果。
type StatsResult struct {
	Up        int64        `json:"up"`
	Down      int64        `json:"down"`
	ProxyUp   int64        `json:"proxy_up"`
	ProxyDown int64        `json:"proxy_down"`
	Series    []StatsPoint `json:"series"`
	Hosts     []StatsItem  `json:"hosts"`
	Processes []StatsItem  `json:"processes"`
	Nodes     []StatsItem  `json:"nodes"`
	Profiles  []StatsItem  `json:"profiles"`
	Rules     []StatsItem  `json:"rules"`
	RuleHits  int64        `json:"rule_hits"`
	Since     string       `json:"since"`
}

// StorageStatus 描述磁盘持久化状态与采集通道健康度。
type StorageStatus struct {
	Dir          string `json:"dir"`
	DaysCount    int    `json:"days_count"`
	TotalBytes   int64  `json:"total_bytes"`
	OldestDay    string `json:"oldest_day"`
	NewestDay    string `json:"newest_day"`
	WsConnected  bool   `json:"ws_connected"`
	LastSampleAt string `json:"last_sample_at,omitempty"`
	LastError    string `json:"last_error,omitempty"`
}

// ConnectionSnapshot 对应 Mihomo /connections 接口单条连接的 JSON 结构。
type ConnectionSnapshot struct {
	ID          string             `json:"id"`
	Upload      int64              `json:"upload"`
	Download    int64              `json:"download"`
	Chains      []string           `json:"chains"`
	Rule        string             `json:"rule"`
	RulePayload string             `json:"rulePayload"`
	Metadata    ConnectionMetadata `json:"metadata"`
}

// ConnectionMetadata 对应 Mihomo 连接中的元数据字段。
type ConnectionMetadata struct {
	Host        string `json:"host"`
	SniffHost   string `json:"sniffHost"`
	DstIP       string `json:"destinationIP"`
	Process     string `json:"process"`
	ProcessPath string `json:"processPath"`
}

// ConnectionsMessage 对应 Mihomo /connections 的外层消息。
type ConnectionsMessage struct {
	Connections []ConnectionSnapshot `json:"connections"`
}
