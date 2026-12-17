package iprisk

const (
	LevelLow      = "low"
	LevelMedium   = "medium"
	LevelHigh     = "high"
	LevelVeryHigh = "very_high"
)

// IPInfo 表示出口 IP 的归属地与网络运营商信息。
type IPInfo struct {
	IP          string `json:"ip"`
	CountryCode string `json:"country_code"`
	Country     string `json:"country"`
	Region      string `json:"region"`
	City        string `json:"city"`
	ISP         string `json:"isp"`
	Org         string `json:"org"`
	ASN         string `json:"asn"`
	Timezone    string `json:"timezone"`
	Source      string `json:"source"`
}

// RiskInfo 表示 Scamalytics 等来源解析出的 IP 风险评估结果。
type RiskInfo struct {
	IP           string `json:"ip"`
	Score        int    `json:"score"`
	Level        string `json:"level"`
	RiskText     string `json:"risk_text"`
	IsProxy      bool   `json:"is_proxy"`
	IsVPN        bool   `json:"is_vpn"`
	IsDatacenter bool   `json:"is_datacenter"`
	IsTor        bool   `json:"is_tor"`
	Hostname     string `json:"hostname,omitempty"`
	ASN          string `json:"asn,omitempty"`
	ISP          string `json:"isp,omitempty"`
	Organization string `json:"organization,omitempty"`
	Source       string `json:"source"`
	CheckedAt    string `json:"checked_at"`
	Cached       bool   `json:"cached"`
}

// CheckResult 为出口 IP 检测接口的综合响应。
type CheckResult struct {
	Info  *IPInfo   `json:"info,omitempty"`
	Risk  *RiskInfo `json:"risk,omitempty"`
	Error string    `json:"error,omitempty"`
}
