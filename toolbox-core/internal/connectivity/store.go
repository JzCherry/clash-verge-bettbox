package connectivity

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	storeSubDir     = "connectivity"
	targetsFileName = "targets.json"
	targetsVersion  = 1
)

type targetsFile struct {
	Version int            `json:"version"`
	Targets []PlatformMeta `json:"targets"`
}

// Store 负责持久化连通性测试目标清单（开关、排序、增删与自定义目标）。
type Store struct {
	dir string
}

func NewStore(dataDir string) *Store {
	dir := ""
	if dataDir != "" {
		dir = filepath.Join(dataDir, storeSubDir)
	}
	return &Store{dir: dir}
}

func defaultMetas(catalog []platformDef) []PlatformMeta {
	out := make([]PlatformMeta, len(catalog))
	for i, def := range catalog {
		m := def.meta
		m.Enabled = true
		m.Builtin = true
		out[i] = m
	}
	return out
}

func isValidCategory(cat string) bool {
	switch cat {
	case CategoryAI, CategoryStreaming, CategoryService, CategoryCNHK:
		return true
	default:
		return false
	}
}

func normalizeTargetURL(raw string) (string, string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", "", fmt.Errorf("custom target url is required")
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "https://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", "", fmt.Errorf("invalid url %q: %w", raw, err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", "", fmt.Errorf("unsupported url scheme %q (only http/https allowed)", u.Scheme)
	}
	if strings.TrimSpace(u.Host) == "" {
		return "", "", fmt.Errorf("invalid url %q: missing host", raw)
	}
	u.Scheme = scheme
	return u.String(), u.Hostname(), nil
}

func sanitizeTargets(input []PlatformMeta, builtins map[string]platformDef) ([]PlatformMeta, error) {
	out := make([]PlatformMeta, 0, len(input))
	seen := make(map[string]bool, len(input))
	nowBase := time.Now().UnixMilli()

	for idx, item := range input {
		id := strings.TrimSpace(item.ID)
		if def, isBuiltinID := builtins[id]; isBuiltinID && (item.Builtin || strings.TrimSpace(item.URL) == "") {
			if seen[id] {
				continue
			}
			seen[id] = true
			name := strings.TrimSpace(item.Name)
			if name == "" {
				name = def.meta.Name
			}
			cat := strings.TrimSpace(item.Category)
			if !isValidCategory(cat) {
				cat = def.meta.Category
			}
			out = append(out, PlatformMeta{
				ID:       id,
				Name:     name,
				Category: cat,
				Enabled:  item.Enabled,
				Builtin:  true,
			})
			continue
		}

		// 若显式标记 builtin 但已不在当前内置目录中（如已移除的 mytvsuper），忽略该项
		if item.Builtin && strings.TrimSpace(item.URL) == "" {
			continue
		}

		// 自定义目标
		normURL, host, err := normalizeTargetURL(item.URL)
		if err != nil {
			return nil, err
		}
		if id == "" || builtins[id].meta.ID != "" {
			id = fmt.Sprintf("custom_%d_%d", nowBase, idx)
		}
		for seen[id] {
			id = fmt.Sprintf("%s_%d", id, idx)
		}
		seen[id] = true

		name := strings.TrimSpace(item.Name)
		if name == "" {
			name = host
		}
		cat := strings.TrimSpace(item.Category)
		if !isValidCategory(cat) {
			cat = CategoryService
		}
		out = append(out, PlatformMeta{
			ID:       id,
			Name:     name,
			Category: cat,
			Enabled:  item.Enabled,
			Builtin:  false,
			URL:      normURL,
		})
	}
	return out, nil
}

func (s *Store) Load(catalog []platformDef, builtins map[string]platformDef) []PlatformMeta {
	def := defaultMetas(catalog)
	if s.dir == "" {
		return def
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, targetsFileName))
	if err != nil {
		return def
	}
	var loaded targetsFile
	if err := json.Unmarshal(raw, &loaded); err != nil || loaded.Targets == nil {
		return def
	}
	sanitized, err := sanitizeTargets(loaded.Targets, builtins)
	if err != nil {
		return def
	}
	return sanitized
}

func (s *Store) Save(targets []PlatformMeta, builtins map[string]platformDef) ([]PlatformMeta, error) {
	sanitized, err := sanitizeTargets(targets, builtins)
	if err != nil {
		return nil, err
	}
	if s.dir == "" {
		return sanitized, nil
	}
	payload := targetsFile{
		Version: targetsVersion,
		Targets: sanitized,
	}
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := writeFileAtomic(filepath.Join(s.dir, targetsFileName), data); err != nil {
		return nil, err
	}
	return sanitized, nil
}

func (s *Store) Reset(catalog []platformDef, builtins map[string]platformDef) ([]PlatformMeta, error) {
	return s.Save(defaultMetas(catalog), builtins)
}

func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
