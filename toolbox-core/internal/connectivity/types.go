package connectivity

const (
	CategoryAI        = "ai"
	CategoryStreaming = "streaming"
	CategoryService   = "service"
	CategoryCNHK      = "cn_hk"

	StatusPending     = "pending"
	StatusUnlocked    = "unlocked"
	StatusOriginals   = "originals"
	StatusRestricted  = "restricted"
	StatusUnsupported = "unsupported"
	StatusFailed      = "failed"
)

// PlatformMeta 描述单个待测平台元信息。
type PlatformMeta struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	Enabled  bool   `json:"enabled"`
	Builtin  bool   `json:"builtin"`
	URL      string `json:"url,omitempty"`
}

// SavePlatformsRequest 表示保存目标列表的请求体。
type SavePlatformsRequest struct {
	Platforms []PlatformMeta `json:"platforms"`
}

// PlatformResult 描述某平台在某次检测中的结果。
type PlatformResult struct {
	PlatformID string `json:"platform_id"`
	Name       string `json:"name"`
	Category   string `json:"category"`
	Status     string `json:"status"`
	Region     string `json:"region,omitempty"`
	Detail     string `json:"detail,omitempty"`
	LatencyMs  int64  `json:"latency_ms"`
	CheckedAt  string `json:"checked_at,omitempty"`
}

// SingleRunRequest 表示单节点检测请求。
type SingleRunRequest struct {
	Proxy     string   `json:"proxy"`
	Platforms []string `json:"platforms,omitempty"`
}

// SingleState 表示单节点流式检测的实时快照。
type SingleState struct {
	RunID     uint64           `json:"run_id"`
	Running   bool             `json:"running"`
	Proxy     string           `json:"proxy"`
	Total     int              `json:"total"`
	Completed int              `json:"completed"`
	Results   []PlatformResult `json:"results"`
	Error     string           `json:"error,omitempty"`
}

// BatchRunRequest 表示多节点并发批量检测请求。
type BatchRunRequest struct {
	Proxies     []string `json:"proxies"`
	Platforms   []string `json:"platforms,omitempty"`
	Concurrency int      `json:"concurrency,omitempty"`
}

// NodeBatchRow 表示批量矩阵中单个节点的一行结果。
type NodeBatchRow struct {
	Proxy   string                    `json:"proxy"`
	Done    bool                      `json:"done"`
	Results map[string]PlatformResult `json:"results"`
	Error   string                    `json:"error,omitempty"`
}

// BatchState 表示多节点批量检测的实时进度。
type BatchState struct {
	RunID          uint64         `json:"run_id"`
	Running        bool           `json:"running"`
	TotalNodes     int            `json:"total_nodes"`
	CompletedNodes int            `json:"completed_nodes"`
	Platforms      []string       `json:"platforms"`
	Rows           []NodeBatchRow `json:"rows"`
	Error          string         `json:"error,omitempty"`
}
