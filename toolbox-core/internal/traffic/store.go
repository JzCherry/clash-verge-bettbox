package traffic

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type trafficPair [2]int64

func (p *trafficPair) add(up, down int64) {
	p[0] += up
	p[1] += down
}

func (p trafficPair) sum() int64 {
	return p[0] + p[1]
}

type trafficEntry struct {
	Traffic trafficPair             `json:"t"`
	Hits    int64                   `json:"h,omitempty"`
	Path    string                  `json:"p,omitempty"`
	Subs    map[string]*trafficPair `json:"s,omitempty"`
}

type trafficDay struct {
	Total     trafficPair              `json:"total"`
	Proxy     trafficPair              `json:"proxy"`
	Hours     [24]trafficPair          `json:"hours"`
	Hosts     map[string]*trafficEntry `json:"hosts,omitempty"`
	Processes map[string]*trafficEntry `json:"processes,omitempty"`
	Nodes     map[string]*trafficEntry `json:"nodes,omitempty"`
	Profiles  map[string]*trafficEntry `json:"profiles,omitempty"`
	Rules     map[string]*trafficEntry `json:"rules,omitempty"`
}

func sanitizeSettings(s Settings) Settings {
	if s.RetentionDays < 0 {
		s.RetentionDays = defaultRetention
	} else if s.RetentionDays > maxRetentionDays {
		s.RetentionDays = maxRetentionDays
	}
	return s
}

func loadSettings(dir string) Settings {
	settings := DefaultSettings()
	if dir == "" {
		return settings
	}
	raw, err := os.ReadFile(filepath.Join(dir, settingsFileName))
	if err != nil {
		return settings
	}
	if err := json.Unmarshal(raw, &settings); err != nil {
		return DefaultSettings()
	}
	return sanitizeSettings(settings)
}

func saveSettings(dir string, s Settings) error {
	if dir == "" {
		return nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(sanitizeSettings(s), "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, settingsFileName), data)
}

func encodeDayBytes(day *trafficDay) ([]byte, error) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	if err := json.NewEncoder(gz).Encode(day); err != nil {
		_ = gz.Close()
		return nil, err
	}
	if err := gz.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func readDayFile(path string) *trafficDay {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	gz, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil
	}
	defer func() { _ = gz.Close() }()
	day := &trafficDay{}
	if err := json.NewDecoder(gz).Decode(day); err != nil {
		return nil
	}
	return day
}

func writeFileAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func listTrafficDays(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var keys []string
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, dayFileExt) {
			continue
		}
		key := strings.TrimSuffix(name, dayFileExt)
		if _, err := time.Parse(dayLayout, key); err == nil {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	return keys
}

func computeStorageUsage(dir string) (daysCount int, totalBytes int64, oldest string, newest string) {
	keys := listTrafficDays(dir)
	daysCount = len(keys)
	if daysCount > 0 {
		oldest = keys[0]
		newest = keys[daysCount-1]
	}
	for _, key := range keys {
		if info, err := os.Stat(filepath.Join(dir, key+dayFileExt)); err == nil {
			totalBytes += info.Size()
		}
	}
	if info, err := os.Stat(filepath.Join(dir, settingsFileName)); err == nil {
		totalBytes += info.Size()
	}
	return
}
