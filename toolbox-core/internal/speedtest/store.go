package speedtest

import (
	"encoding/json"
	"os"
	"path/filepath"
)

const (
	subDirName       = "speedtest"
	settingsFileName = "settings.json"
	historyFileName  = "history.json"
	maxHistoryCount  = 100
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
