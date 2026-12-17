package traffic

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestObserveDeltaDeduplication(t *testing.T) {
	dir := t.TempDir()
	c := NewCollector(dir, "MainProfile")
	fixed := time.Date(2026, 12, 16, 10, 15, 0, 0, time.Local)
	c.nowFn = func() time.Time { return fixed }

	// 第一次采样：累计 100/200，命中规则一次
	c.ObserveSnapshot([]ConnectionSnapshot{
		{
			ID:          "conn-1",
			Upload:      100,
			Download:    200,
			Chains:      []string{"HK-01", "Proxy"},
			Rule:        "DOMAIN-SUFFIX",
			RulePayload: "github.com",
			Metadata: ConnectionMetadata{
				Host:        "api.github.com",
				Process:     "curl.exe",
				ProcessPath: `C:\Windows\System32\curl.exe`,
			},
		},
	})

	// 第二次采样：总流量上升到 160/500（增量应为 60/300），规则命中不重复叠加
	c.ObserveSnapshot([]ConnectionSnapshot{
		{
			ID:          "conn-1",
			Upload:      160,
			Download:    500,
			Chains:      []string{"HK-01", "Proxy"},
			Rule:        "DOMAIN-SUFFIX",
			RulePayload: "github.com",
			Metadata: ConnectionMetadata{
				Host:        "api.github.com",
				Process:     "curl.exe",
				ProcessPath: `C:\Windows\System32\curl.exe`,
			},
		},
	})

	res := c.Query(Query{Start: "2026-12-16", End: "2026-12-16"})
	if res.Up != 160 || res.Down != 500 {
		t.Fatalf("expected 160/500, got %d/%d", res.Up, res.Down)
	}
	if res.ProxyUp != 160 || res.ProxyDown != 500 {
		t.Fatalf("expected proxy 160/500, got %d/%d", res.ProxyUp, res.ProxyDown)
	}
	if res.RuleHits != 1 {
		t.Fatalf("expected 1 rule hit, got %d", res.RuleHits)
	}
	if len(res.Series) != 24 || res.Series[10].Up != 160 || res.Series[10].Down != 500 {
		t.Fatalf("unexpected hourly series at 10:00: %+v", res.Series)
	}
}

func TestDomainGroupingAndSubdomainDrilldown(t *testing.T) {
	dir := t.TempDir()
	c := NewCollector(dir, "Work")
	fixed := time.Date(2026, 12, 16, 14, 0, 0, 0, time.Local)
	c.nowFn = func() time.Time { return fixed }

	c.ObserveSnapshot([]ConnectionSnapshot{
		{
			ID:       "c1",
			Upload:   10,
			Download: 90,
			Chains:   []string{"JP-01"},
			Metadata: ConnectionMetadata{Host: "api.github.com."},
		},
		{
			ID:       "c2",
			Upload:   20,
			Download: 80,
			Chains:   []string{"DIRECT"},
			Metadata: ConnectionMetadata{Host: "raw.githubusercontent.com"},
		},
		{
			ID:       "c3",
			Upload:   30,
			Download: 70,
			Chains:   []string{"JP-01"},
			Metadata: ConnectionMetadata{Host: "gist.github.com"},
		},
	})

	res := c.Query(Query{Start: "2026-12-16", End: "2026-12-16"})
	if res.Up != 60 || res.Down != 240 {
		t.Fatalf("expected total 60/240, got %d/%d", res.Up, res.Down)
	}
	// DIRECT 的 c2 不计入 ProxyUp/ProxyDown
	if res.ProxyUp != 40 || res.ProxyDown != 160 {
		t.Fatalf("expected proxy 40/160, got %d/%d", res.ProxyUp, res.ProxyDown)
	}
	if len(res.Hosts) != 2 {
		t.Fatalf("expected 2 root domains, got %d: %+v", len(res.Hosts), res.Hosts)
	}

	detail := c.Query(Query{Start: "2026-12-16", End: "2026-12-16", Host: "github.com"})
	if len(detail.Hosts) != 1 || detail.Hosts[0].Name != "github.com" {
		t.Fatalf("unexpected host detail: %+v", detail.Hosts)
	}
	if len(detail.Hosts[0].Subs) != 2 {
		t.Fatalf("expected 2 subdomains under github.com, got %+v", detail.Hosts[0].Subs)
	}
}

func TestFlushReloadAndRetention(t *testing.T) {
	dir := t.TempDir()
	c1 := NewCollector(dir, "Default")
	day1 := time.Date(2026, 12, 1, 9, 0, 0, 0, time.Local)
	c1.nowFn = func() time.Time { return day1 }
	c1.ObserveSnapshot([]ConnectionSnapshot{
		{
			ID:       "a",
			Upload:   111,
			Download: 222,
			Chains:   []string{"US-01"},
			Metadata: ConnectionMetadata{Host: "example.com"},
		},
	})
	c1.Flush()

	// 验证落盘后重启 Collector 可完整恢复历史
	c2 := NewCollector(dir, "Default")
	res := c2.Query(Query{Start: "2026-12-01", End: "2026-12-01"})
	if res.Up != 111 || res.Down != 222 || res.Since != "2026-12-01" {
		t.Fatalf("failed to reload flushed traffic: %+v", res)
	}

	// 验证保留天数=0（永久保留）不会删除 15 天前的文件
	_, err := c2.UpdateSettings(Settings{Enable: true, Detail: true, RetentionDays: 0})
	if err != nil {
		t.Fatalf("update settings failed: %v", err)
	}
	day16 := time.Date(2026, 12, 16, 9, 0, 0, 0, time.Local)
	c2.nowFn = func() time.Time { return day16 }
	c2.ObserveSnapshot([]ConnectionSnapshot{
		{ID: "b", Upload: 10, Download: 20, Chains: []string{"US-01"}, Metadata: ConnectionMetadata{Host: "example.org"}},
	})
	c2.Flush()
	oldFile := filepath.Join(dir, statsSubDir, "2026-12-01"+dayFileExt)
	if _, err := os.Stat(oldFile); err != nil {
		t.Fatalf("expected permanent file %s to remain, err=%v", oldFile, err)
	}

	// 验证保留天数=7 会自动清理 15 天前文件
	_, err = c2.UpdateSettings(Settings{Enable: true, Detail: true, RetentionDays: 7})
	if err != nil {
		t.Fatalf("update settings failed: %v", err)
	}
	c2.Flush()
	if _, err := os.Stat(oldFile); !os.IsNotExist(err) {
		t.Fatalf("expected expired file %s to be deleted", oldFile)
	}
}
