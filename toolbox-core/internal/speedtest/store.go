package speedtest

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	subDirName             = "speedtest"
	settingsFileName       = "settings.json"
	historyFileName        = "history.json"
	packetLossHistoryFile  = "packetloss_history.json"
	monitorSettingsFile    = "monitor_settings.json"
	monitorSamplesFile     = "monitor_samples.json"
	syncMetaFile           = "sync_meta.json"
	maxHistoryCount        = 300
	maxMonitorSamplesTotal = 15000
	maxMonitorProxies      = 12
)

type Store struct {
	dir string
}

func NewStore(dataDir string) *Store {
	dir := ""
	if dataDir != "" {
		dir = filepath.Join(dataDir, subDirName)
	}
	return &Store{dir: dir}
}

func sanitizeSettings(s Settings) Settings {
	switch s.Provider {
	case ProviderApple, ProviderCloudflare, ProviderSpeedtest:
	default:
		s.Provider = ProviderApple
	}
	switch s.Protocol {
	case ProtocolH1, ProtocolH2, ProtocolH3:
	default:
		s.Protocol = ProtocolH2
	}
	if s.Duration < 5 {
		s.Duration = 10
	} else if s.Duration > 30 {
		s.Duration = 30
	}
	if s.PacketLoss == nil {
		s.PacketLoss = boolPtr(true)
	}
	s.DeviceName = strings.TrimSpace(s.DeviceName)
	if len([]rune(s.DeviceName)) > 48 {
		r := []rune(s.DeviceName)
		s.DeviceName = string(r[:48])
	}
	return s
}

func (s *Store) LoadSettings() Settings {
	def := DefaultSettings()
	if s.dir == "" {
		return def
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, settingsFileName))
	if err != nil {
		return def
	}
	var loaded Settings
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return def
	}
	return sanitizeSettings(loaded)
}

func (s *Store) SaveSettings(cfg Settings) (Settings, error) {
	cfg = sanitizeSettings(cfg)
	if s.dir == "" {
		return cfg, nil
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return cfg, err
	}
	return cfg, writeFileAtomic(filepath.Join(s.dir, settingsFileName), data)
}

func (s *Store) ListHistory() []Record {
	if s.dir == "" {
		return []Record{}
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, historyFileName))
	if err != nil {
		return []Record{}
	}
	var records []Record
	if err := json.Unmarshal(raw, &records); err != nil || records == nil {
		return []Record{}
	}
	return records
}

func (s *Store) saveHistory(records []Record) error {
	if s.dir == "" {
		return nil
	}
	if len(records) > maxHistoryCount {
		records = records[:maxHistoryCount]
	}
	data, err := json.MarshalIndent(records, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(s.dir, historyFileName), data)
}

func (s *Store) AppendHistory(record Record) ([]Record, error) {
	records := s.ListHistory()
	updated := make([]Record, 0, len(records)+1)
	updated = append(updated, record)
	updated = append(updated, records...)
	if len(updated) > maxHistoryCount {
		updated = updated[:maxHistoryCount]
	}
	return updated, s.saveHistory(updated)
}

func (s *Store) DeleteHistory(ts int64) ([]Record, error) {
	records := s.ListHistory()
	filtered := make([]Record, 0, len(records))
	for _, r := range records {
		if r.Time != ts {
			filtered = append(filtered, r)
		}
	}
	return filtered, s.saveHistory(filtered)
}

func (s *Store) ClearHistory() error {
	return s.saveHistory([]Record{})
}

func sanitizeMonitorSettings(cfg MonitorSettings) MonitorSettings {
	switch cfg.Mode {
	case MonitorModePeriodic, MonitorModeContinuous:
	default:
		cfg.Mode = MonitorModePeriodic
	}
	if cfg.IntervalMinutes < 1 {
		cfg.IntervalMinutes = 5
	} else if cfg.IntervalMinutes > 60 {
		cfg.IntervalMinutes = 60
	}
	if cfg.ContinuousSec < 1 {
		cfg.ContinuousSec = 3
	} else if cfg.ContinuousSec > 30 {
		cfg.ContinuousSec = 30
	}
	if cfg.BucketMinutes < 1 {
		cfg.BucketMinutes = 5
	} else if cfg.BucketMinutes > 30 {
		cfg.BucketMinutes = 30
	}
	cfg.Proxy = strings.TrimSpace(cfg.Proxy)
	cleanProxies := make([]string, 0, len(cfg.Proxies))
	seen := make(map[string]struct{}, len(cfg.Proxies))
	for _, p := range cfg.Proxies {
		name := strings.TrimSpace(p)
		if name == "" {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		seen[name] = struct{}{}
		cleanProxies = append(cleanProxies, name)
		if len(cleanProxies) >= maxMonitorProxies {
			break
		}
	}
	if len(cleanProxies) == 0 && cfg.Proxy != "" {
		cleanProxies = []string{cfg.Proxy}
	}
	cfg.Proxies = cleanProxies
	if len(cfg.Proxies) == 1 {
		cfg.Proxy = cfg.Proxies[0]
	} else {
		cfg.Proxy = ""
	}
	cfg.Target = strings.TrimSpace(cfg.Target)
	if cfg.Target == "" {
		cfg.Target = "auto"
	}
	switch strings.ToLower(strings.TrimSpace(cfg.ProbeProtocol)) {
	case MonitorProbeHTTP:
		cfg.ProbeProtocol = MonitorProbeHTTP
	default:
		cfg.ProbeProtocol = MonitorProbeAuto
	}
	ht := strings.TrimSpace(cfg.HTTPTarget)
	lowerHT := strings.ToLower(ht)
	switch lowerHT {
	case "google", "youtube", "github", "openai", "cloudflare":
		cfg.HTTPTarget = lowerHT
	default:
		if (strings.HasPrefix(lowerHT, "http://") || strings.HasPrefix(lowerHT, "https://")) && len(ht) <= 256 {
			cfg.HTTPTarget = ht
		} else {
			cfg.HTTPTarget = "google"
		}
	}
	if cfg.AlertThreshold <= 0 {
		cfg.AlertThreshold = 2.0
	} else if cfg.AlertThreshold < 0.5 {
		cfg.AlertThreshold = 0.5
	} else if cfg.AlertThreshold > 50 {
		cfg.AlertThreshold = 50
	}
	if cfg.RetentionDays < 1 {
		cfg.RetentionDays = 7
	} else if cfg.RetentionDays > 90 {
		cfg.RetentionDays = 90
	}
	return cfg
}

func recordKey(id, device string, ts int64, proxy string) string {
	if strings.TrimSpace(id) != "" {
		return strings.TrimSpace(id)
	}
	return fmt.Sprintf("%s|%d|%s", strings.TrimSpace(device), ts, strings.TrimSpace(proxy))
}

func (s *Store) SaveHistory(records []Record) error {
	return s.saveHistory(records)
}

func (s *Store) DeleteHistoryByID(id string, ts int64) ([]Record, error) {
	records := s.ListHistory()
	filtered := make([]Record, 0, len(records))
	for _, r := range records {
		if id != "" && r.ID != "" {
			if r.ID == id {
				continue
			}
		} else if ts > 0 && r.Time == ts {
			continue
		}
		filtered = append(filtered, r)
	}
	return filtered, s.saveHistory(filtered)
}

func (s *Store) ListPacketLossHistory() []PacketLossRecord {
	if s.dir == "" {
		return []PacketLossRecord{}
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, packetLossHistoryFile))
	if err != nil {
		return []PacketLossRecord{}
	}
	var records []PacketLossRecord
	if err := json.Unmarshal(raw, &records); err != nil || records == nil {
		return []PacketLossRecord{}
	}
	return records
}

func (s *Store) SavePacketLossHistory(records []PacketLossRecord) error {
	if s.dir == "" {
		return nil
	}
	if len(records) > maxHistoryCount {
		records = records[:maxHistoryCount]
	}
	data, err := json.MarshalIndent(records, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(s.dir, packetLossHistoryFile), data)
}

func (s *Store) AppendPacketLossHistory(record PacketLossRecord) ([]PacketLossRecord, error) {
	records := s.ListPacketLossHistory()
	updated := make([]PacketLossRecord, 0, len(records)+1)
	updated = append(updated, record)
	updated = append(updated, records...)
	if len(updated) > maxHistoryCount {
		updated = updated[:maxHistoryCount]
	}
	return updated, s.SavePacketLossHistory(updated)
}

func (s *Store) DeletePacketLossHistory(id string, ts int64) ([]PacketLossRecord, error) {
	records := s.ListPacketLossHistory()
	filtered := make([]PacketLossRecord, 0, len(records))
	for _, r := range records {
		if id != "" && r.ID != "" {
			if r.ID == id {
				continue
			}
		} else if ts > 0 && r.Time == ts {
			continue
		}
		filtered = append(filtered, r)
	}
	return filtered, s.SavePacketLossHistory(filtered)
}

func (s *Store) ClearPacketLossHistory() error {
	return s.SavePacketLossHistory([]PacketLossRecord{})
}

func (s *Store) LoadMonitorSettings() MonitorSettings {
	def := DefaultMonitorSettings()
	if s.dir == "" {
		return def
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, monitorSettingsFile))
	if err != nil {
		return def
	}
	var loaded MonitorSettings
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return def
	}
	return sanitizeMonitorSettings(loaded)
}

func (s *Store) SaveMonitorSettings(cfg MonitorSettings) (MonitorSettings, error) {
	cfg = sanitizeMonitorSettings(cfg)
	if s.dir == "" {
		return cfg, nil
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return cfg, err
	}
	return cfg, writeFileAtomic(filepath.Join(s.dir, monitorSettingsFile), data)
}

func pruneMonitorSamples(samples []MonitorSample, retentionDays int) []MonitorSample {
	if retentionDays <= 0 {
		retentionDays = 7
	}
	cutoff := time.Now().Add(-time.Duration(retentionDays) * 24 * time.Hour).UnixMilli()
	out := make([]MonitorSample, 0, len(samples))
	for _, item := range samples {
		if item.Time >= cutoff {
			out = append(out, item)
		}
	}
	slices.SortFunc(out, func(a, b MonitorSample) int {
		switch {
		case a.Time < b.Time:
			return -1
		case a.Time > b.Time:
			return 1
		default:
			return strings.Compare(a.ID, b.ID)
		}
	})
	if len(out) > maxMonitorSamplesTotal {
		out = out[len(out)-maxMonitorSamplesTotal:]
	}
	return out
}

func (s *Store) ListMonitorSamples() []MonitorSample {
	if s.dir == "" {
		return []MonitorSample{}
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, monitorSamplesFile))
	if err != nil {
		return []MonitorSample{}
	}
	var samples []MonitorSample
	if err := json.Unmarshal(raw, &samples); err != nil || samples == nil {
		return []MonitorSample{}
	}
	return samples
}

func (s *Store) SaveMonitorSamples(samples []MonitorSample, retentionDays int) ([]MonitorSample, error) {
	pruned := pruneMonitorSamples(samples, retentionDays)
	if s.dir == "" {
		return pruned, nil
	}
	data, err := json.Marshal(pruned)
	if err != nil {
		return pruned, err
	}
	return pruned, writeFileAtomic(filepath.Join(s.dir, monitorSamplesFile), data)
}

func (s *Store) AppendMonitorSample(sample MonitorSample, retentionDays int) ([]MonitorSample, error) {
	return s.AppendMonitorSamples([]MonitorSample{sample}, retentionDays)
}

func (s *Store) AppendMonitorSamples(batch []MonitorSample, retentionDays int) ([]MonitorSample, error) {
	samples := s.ListMonitorSamples()
	samples = append(samples, batch...)
	return s.SaveMonitorSamples(samples, retentionDays)
}

func (s *Store) ClearMonitorSamples() error {
	_, err := s.SaveMonitorSamples([]MonitorSample{}, 7)
	return err
}

func (s *Store) LoadSyncMeta() SyncMeta {
	if s.dir == "" {
		return SyncMeta{}
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, syncMetaFile))
	if err != nil {
		return SyncMeta{}
	}
	var meta SyncMeta
	if err := json.Unmarshal(raw, &meta); err != nil {
		return SyncMeta{}
	}
	return meta
}

func (s *Store) SaveSyncMeta(meta SyncMeta) error {
	if s.dir == "" {
		return nil
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(s.dir, syncMetaFile), data)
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
