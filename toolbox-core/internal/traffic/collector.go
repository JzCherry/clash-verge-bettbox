package traffic

import (
	"cmp"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/net/publicsuffix"
)

type connKey struct {
	host    string
	domain  string
	process string
	path    string
	node    string
	profile string
	rule    string
	direct  bool
}

type trackedConn struct {
	up   int64
	down int64
	seen uint64
	key  connKey
}

// Collector 负责接收 Mihomo 连接快照、去重累加并按天刷盘持久化。
type Collector struct {
	mu           sync.Mutex
	writeMu      sync.Mutex
	enabled      atomic.Bool
	dir          string
	days         map[string]*trafficDay
	dirty        map[string]bool
	conns        map[string]*trackedConn
	settings     Settings
	profile      string
	generation   uint64
	cleanedDay   string
	timer        *time.Timer
	nowFn        func() time.Time
	wsConnected  atomic.Bool
	lastSampleAt atomic.Int64
	lastErrMu    sync.RWMutex
	lastErr      string
	pullOnceFn   func()
}

// NewCollector 创建并初始化长期流量统计收集器。
func NewCollector(dataDir, profile string) *Collector {
	statsDir := ""
	if dataDir != "" {
		statsDir = filepath.Join(dataDir, statsSubDir)
	}
	settings := loadSettings(statsDir)
	c := &Collector{
		dir:      statsDir,
		days:     map[string]*trafficDay{},
		dirty:    map[string]bool{},
		conns:    map[string]*trackedConn{},
		settings: settings,
		profile:  profile,
		nowFn:    time.Now,
	}
	c.enabled.Store(c.dir != "" && settings.Enable)
	return c
}

// SetProfile 更新当前激活的配置名称。
func (c *Collector) SetProfile(profile string) {
	c.mu.Lock()
	c.profile = profile
	c.mu.Unlock()
}

// SetPullOnceFn 注入兜底单次拉取函数。
func (c *Collector) SetPullOnceFn(fn func()) {
	c.mu.Lock()
	c.pullOnceFn = fn
	c.mu.Unlock()
}

// SetWSStatus 记录 WebSocket 采集连接健康状态。
func (c *Collector) SetWSStatus(connected bool, errMsg string) {
	c.wsConnected.Store(connected)
	c.lastErrMu.Lock()
	c.lastErr = errMsg
	c.lastErrMu.Unlock()
}

// Settings 返回当前配置的副本。
func (c *Collector) Settings() Settings {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.settings
}

// UpdateSettings 更新并持久化流量统计配置。
func (c *Collector) UpdateSettings(next Settings) (Settings, error) {
	next = sanitizeSettings(next)
	c.mu.Lock()
	if next.RetentionDays != c.settings.RetentionDays {
		c.cleanedDay = ""
	}
	c.settings = next
	enabled := c.dir != "" && next.Enable
	prev := c.enabled.Swap(enabled)
	if !enabled {
		c.stopTimerLocked()
		c.conns = map[string]*trackedConn{}
	}
	dir := c.dir
	c.mu.Unlock()

	if prev && !enabled {
		c.Flush()
	}
	if err := saveSettings(dir, next); err != nil {
		return next, err
	}
	return next, nil
}

// Status 返回磁盘存储与采集连接状态。
func (c *Collector) Status() StorageStatus {
	c.mu.Lock()
	dir := c.dir
	c.mu.Unlock()

	daysCount, totalBytes, oldest, newest := computeStorageUsage(dir)
	c.lastErrMu.RLock()
	errMsg := c.lastErr
	c.lastErrMu.RUnlock()

	lastSample := ""
	if ts := c.lastSampleAt.Load(); ts > 0 {
		lastSample = time.Unix(ts, 0).UTC().Format(time.RFC3339)
	}

	return StorageStatus{
		Dir:          dir,
		DaysCount:    daysCount,
		TotalBytes:   totalBytes,
		OldestDay:    oldest,
		NewestDay:    newest,
		WsConnected:  c.wsConnected.Load(),
		LastSampleAt: lastSample,
		LastError:    errMsg,
	}
}

// ObserveSnapshot 根据当前活跃连接快照计算字节增量并计入统计。
func (c *Collector) ObserveSnapshot(conns []ConnectionSnapshot) {
	if !c.enabled.Load() {
		return
	}
	c.lastSampleAt.Store(c.nowFn().Unix())

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.dir == "" || !c.settings.Enable {
		return
	}

	c.generation++
	gen := c.generation
	for i := range conns {
		snap := &conns[i]
		if snap.ID == "" {
			continue
		}
		existing := c.conns[snap.ID]
		if existing == nil {
			key := c.buildConnKey(snap)
			existing = &trackedConn{key: key}
			c.conns[snap.ID] = existing
			c.recordHitLocked(key)
		} else {
			// 允许嗅探域名或链信息补齐，但保持已有非空字段稳定
			c.refreshConnKeyLocked(&existing.key, snap)
		}

		deltaUp := snap.Upload - existing.up
		deltaDown := snap.Download - existing.down
		if deltaUp < 0 {
			deltaUp = 0
		}
		if deltaDown < 0 {
			deltaDown = 0
		}
		existing.up = snap.Upload
		existing.down = snap.Download
		existing.seen = gen

		if deltaUp > 0 || deltaDown > 0 {
			c.recordLocked(existing.key, deltaUp, deltaDown)
		}
	}

	// 清理已关闭的旧连接，避免内存无限增长
	for id, tracked := range c.conns {
		if tracked.seen != gen {
			delete(c.conns, id)
		}
	}
}

func (c *Collector) buildConnKey(snap *ConnectionSnapshot) connKey {
	key := connKey{profile: c.profile}
	if len(snap.Chains) > 0 {
		key.node = snap.Chains[0]
		key.direct = isDirectOutbound(key.node)
	}
	key.rule = formatRuleName(snap.Rule, snap.RulePayload)
	host := normalizeHost(snap.Metadata.Host)
	if host == "" {
		host = normalizeHost(snap.Metadata.SniffHost)
	}
	if host == "" {
		host = normalizeIPHost(snap.Metadata.DstIP)
	}
	key.host = host
	key.domain = extractDomain(host)
	key.process = strings.TrimSpace(snap.Metadata.Process)
	key.path = strings.TrimSpace(snap.Metadata.ProcessPath)
	return key
}

func (c *Collector) refreshConnKeyLocked(key *connKey, snap *ConnectionSnapshot) {
	if key.host == "" {
		host := normalizeHost(snap.Metadata.Host)
		if host == "" {
			host = normalizeHost(snap.Metadata.SniffHost)
		}
		if host == "" {
			host = normalizeIPHost(snap.Metadata.DstIP)
		}
		if host != "" {
			key.host = host
			key.domain = extractDomain(host)
		}
	}
	if key.node == "" && len(snap.Chains) > 0 {
		key.node = snap.Chains[0]
		key.direct = isDirectOutbound(key.node)
	}
}

func isDirectOutbound(node string) bool {
	return strings.EqualFold(node, "DIRECT") ||
		strings.EqualFold(node, "REJECT") ||
		strings.EqualFold(node, "REJECT-DROP") ||
		strings.EqualFold(node, "COMPATIBLE")
}

func formatRuleName(rule, payload string) string {
	if rule == "" || payload == "" {
		return rule
	}
	return rule + "," + payload
}

func normalizeHost(host string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
}

func normalizeIPHost(ipStr string) string {
	ipStr = strings.TrimSpace(ipStr)
	if ipStr == "" {
		return ""
	}
	if addr, err := netip.ParseAddr(ipStr); err == nil {
		return addr.Unmap().String()
	}
	return strings.ToLower(ipStr)
}

func extractDomain(host string) string {
	if host == "" {
		return ""
	}
	if _, err := netip.ParseAddr(host); err == nil {
		return host
	}
	if domain, err := publicsuffix.EffectiveTLDPlusOne(host); err == nil {
		return domain
	}
	return host
}

func (c *Collector) dayLocked(key string) *trafficDay {
	if day := c.days[key]; day != nil {
		return day
	}
	day := readDayFile(filepath.Join(c.dir, key+dayFileExt))
	if day == nil {
		day = &trafficDay{}
	}
	c.days[key] = day
	return day
}

func (c *Collector) touchDayLocked(now time.Time) *trafficDay {
	dayKey := now.Format(dayLayout)
	day := c.dayLocked(dayKey)
	c.dirty[dayKey] = true
	c.armLocked()
	return day
}

func (c *Collector) armLocked() {
	if c.timer != nil || !c.enabled.Load() {
		return
	}
	c.timer = time.AfterFunc(flushInterval, c.tick)
}

func (c *Collector) stopTimerLocked() {
	if c.timer != nil {
		c.timer.Stop()
		c.timer = nil
	}
}

func (c *Collector) tick() {
	c.mu.Lock()
	c.timer = nil
	c.mu.Unlock()
	c.Flush()
	c.mu.Lock()
	if len(c.dirty) > 0 || len(c.conns) > 0 {
		c.armLocked()
	}
	c.mu.Unlock()
}

func (c *Collector) recordHitLocked(key connKey) {
	if !c.settings.Detail || key.rule == "" {
		return
	}
	addRuleEntry(c.touchDayLocked(c.nowFn()), key.rule, 1, 0, 0)
}

func (c *Collector) recordLocked(key connKey, up, down int64) {
	now := c.nowFn()
	day := c.touchDayLocked(now)
	day.Total.add(up, down)
	if !key.direct {
		day.Proxy.add(up, down)
	}
	day.Hours[now.Hour()].add(up, down)
	if !c.settings.Detail {
		return
	}

	if key.domain != "" {
		entry := addTrafficEntry(&day.Hosts, key.domain, up, down, hostLimit)
		if key.host != "" && key.host != key.domain {
			if entry.Subs == nil {
				entry.Subs = map[string]*trafficPair{}
			}
			addPair(entry.Subs, key.host, up, down)
			if len(entry.Subs) > subLimit+subLimit/4 {
				prunePairs(entry.Subs, subLimit)
			}
		}
	}
	if key.process != "" {
		entry := addTrafficEntry(&day.Processes, key.process, up, down, processLimit)
		if key.path != "" {
			entry.Path = key.path
		}
	}
	if key.node != "" {
		addTrafficEntry(&day.Nodes, key.node, up, down, nodeLimit)
	}
	if key.profile != "" {
		addTrafficEntry(&day.Profiles, key.profile, up, down, profileLimit)
	}
	if key.rule != "" {
		addRuleEntry(day, key.rule, 0, up, down)
	}
}

func addRuleEntry(day *trafficDay, rule string, hits, up, down int64) {
	if day.Rules == nil {
		day.Rules = map[string]*trafficEntry{}
	}
	entry := day.Rules[rule]
	if entry == nil {
		entry = &trafficEntry{}
		day.Rules[rule] = entry
	}
	entry.Hits += hits
	entry.Traffic.add(up, down)
	if len(day.Rules) > ruleLimit+ruleLimit/4 {
		pruneEntriesBy(day.Rules, ruleLimit, entryHits)
	}
}

func addTrafficEntry(entries *map[string]*trafficEntry, name string, up, down int64, limit int) *trafficEntry {
	if *entries == nil {
		*entries = map[string]*trafficEntry{}
	}
	entry := (*entries)[name]
	if entry == nil {
		entry = &trafficEntry{}
		(*entries)[name] = entry
	}
	entry.Traffic.add(up, down)
	if len(*entries) > limit+limit/4 {
		pruneEntriesBy(*entries, limit, entryTraffic)
		if kept := (*entries)[name]; kept != nil {
			return kept
		}
		return &trafficEntry{}
	}
	return entry
}

func addPair(pairs map[string]*trafficPair, name string, up, down int64) {
	pair := pairs[name]
	if pair == nil {
		pair = &trafficPair{}
		pairs[name] = pair
	}
	pair.add(up, down)
}

func sortedKeys[T any](values map[string]T, sum func(T) int64) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		if key != "" {
			keys = append(keys, key)
		}
	}
	slices.SortFunc(keys, func(a, b string) int {
		if c := cmp.Compare(sum(values[b]), sum(values[a])); c != 0 {
			return c
		}
		return strings.Compare(a, b)
	})
	return keys
}

func entryTraffic(entry *trafficEntry) int64 { return entry.Traffic.sum() }
func entryHits(entry *trafficEntry) int64    { return entry.Hits }

func pruneEntriesBy(entries map[string]*trafficEntry, limit int, weight func(*trafficEntry) int64) {
	keys := sortedKeys(entries, weight)
	if len(keys) <= limit {
		return
	}
	others := entries[""]
	if others == nil {
		others = &trafficEntry{}
	}
	for _, key := range keys[limit:] {
		others.Traffic.add(entries[key].Traffic[0], entries[key].Traffic[1])
		others.Hits += entries[key].Hits
		delete(entries, key)
	}
	entries[""] = others
}

func prunePairs(pairs map[string]*trafficPair, limit int) {
	keys := sortedKeys(pairs, func(p *trafficPair) int64 { return p.sum() })
	if len(keys) <= limit {
		return
	}
	others := pairs[""]
	if others == nil {
		others = &trafficPair{}
	}
	for _, key := range keys[limit:] {
		others.add(pairs[key][0], pairs[key][1])
		delete(pairs, key)
	}
	pairs[""] = others
}

func pruneDay(day *trafficDay) {
	pruneEntriesBy(day.Hosts, hostLimit, entryTraffic)
	for _, entry := range day.Hosts {
		if entry.Subs != nil {
			prunePairs(entry.Subs, subLimit)
		}
	}
	pruneEntriesBy(day.Processes, processLimit, entryTraffic)
	pruneEntriesBy(day.Nodes, nodeLimit, entryTraffic)
	pruneEntriesBy(day.Profiles, profileLimit, entryTraffic)
	pruneEntriesBy(day.Rules, ruleLimit, entryHits)
}

// Flush 将内存中的脏数据刷盘，并根据保留天数清理超期历史文件（0 表示永久保留）。
func (c *Collector) Flush() {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	type pendingWrite struct {
		key  string
		data []byte
	}

	c.mu.Lock()
	if c.dir == "" {
		c.mu.Unlock()
		return
	}
	dir := c.dir
	now := c.nowFn()
	today := now.Format(dayLayout)
	retention := c.settings.RetentionDays

	var writes []pendingWrite
	for key := range c.dirty {
		day := c.days[key]
		delete(c.dirty, key)
		if day == nil {
			continue
		}
		if key != today {
			pruneDay(day)
		}
		if data, err := encodeDayBytes(day); err == nil {
			writes = append(writes, pendingWrite{key: key, data: data})
		}
	}

	cutoff := ""
	if retention > 0 && c.cleanedDay != today {
		c.cleanedDay = today
		cutoff = now.AddDate(0, 0, -retention+1).Format(dayLayout)
	}
	c.mu.Unlock()

	var failed []string
	if len(writes) > 0 {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			for _, w := range writes {
				failed = append(failed, w.key)
			}
			writes = nil
		}
	}
	for _, w := range writes {
		if err := writeFileAtomic(filepath.Join(dir, w.key+dayFileExt), w.data); err != nil {
			failed = append(failed, w.key)
		}
	}

	if cutoff != "" {
		for _, key := range listTrafficDays(dir) {
			if key < cutoff {
				_ = os.Remove(filepath.Join(dir, key+dayFileExt))
			}
		}
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	for _, key := range failed {
		c.dirty[key] = true
	}
	keepToday := c.enabled.Load()
	for key := range c.days {
		if (key != today || !keepToday) && !c.dirty[key] {
			delete(c.days, key)
		}
	}
}

// Clear 清空内存与磁盘上的全部历史流量记录。
func (c *Collector) Clear() {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	c.mu.Lock()
	dir := c.dir
	c.days = map[string]*trafficDay{}
	c.dirty = map[string]bool{}
	c.cleanedDay = ""
	c.mu.Unlock()

	if dir == "" {
		return
	}
	for _, key := range listTrafficDays(dir) {
		_ = os.Remove(filepath.Join(dir, key+dayFileExt))
	}
}

// Stop 停止定时器并刷盘退出。
func (c *Collector) Stop() {
	c.mu.Lock()
	c.stopTimerLocked()
	c.mu.Unlock()
	c.Flush()
}

type trafficAggregate struct {
	traffic trafficPair
	hits    int64
	path    string
	subs    map[string]*trafficPair
}

func mergeEntries(target map[string]*trafficAggregate, entries map[string]*trafficEntry) {
	for name, entry := range entries {
		if name == "" {
			continue
		}
		agg := target[name]
		if agg == nil {
			agg = &trafficAggregate{}
			target[name] = agg
		}
		agg.traffic.add(entry.Traffic[0], entry.Traffic[1])
		agg.hits += entry.Hits
		if entry.Path != "" {
			agg.path = entry.Path
		}
		for sub, pair := range entry.Subs {
			if sub == "" {
				continue
			}
			if agg.subs == nil {
				agg.subs = map[string]*trafficPair{}
			}
			addPair(agg.subs, sub, pair[0], pair[1])
		}
	}
}

func aggTraffic(a *trafficAggregate) int64 { return a.traffic.sum() }
func aggHits(a *trafficAggregate) int64    { return a.hits }

func topItems(aggs map[string]*trafficAggregate, top, subTop int, weight func(*trafficAggregate) int64) []StatsItem {
	keys := sortedKeys(aggs, weight)
	if top > 0 && len(keys) > top {
		keys = keys[:top]
	}
	items := make([]StatsItem, 0, len(keys))
	for _, key := range keys {
		agg := aggs[key]
		item := StatsItem{
			Name: key,
			Up:   agg.traffic[0],
			Down: agg.traffic[1],
			Hits: agg.hits,
			Path: agg.path,
		}
		if subTop > 0 && len(agg.subs) > 0 {
			subKeys := sortedKeys(agg.subs, func(p *trafficPair) int64 { return p.sum() })
			if len(subKeys) > subTop {
				subKeys = subKeys[:subTop]
			}
			for _, sub := range subKeys {
				pair := agg.subs[sub]
				item.Subs = append(item.Subs, StatsItem{
					Name: sub,
					Up:   pair[0],
					Down: pair[1],
				})
			}
		}
		items = append(items, item)
	}
	return items
}

func expandDays(start, end string) []string {
	from, err := time.Parse(dayLayout, start)
	if err != nil {
		return nil
	}
	to, err := time.Parse(dayLayout, end)
	if err != nil || to.Before(from) {
		return nil
	}
	var days []string
	for day := from; !day.After(to) && len(days) < maxSeriesDays; day = day.AddDate(0, 0, 1) {
		days = append(days, day.Format(dayLayout))
	}
	return days
}

func (c *Collector) loadMissingDays(keys []string) map[string]*trafficDay {
	c.mu.Lock()
	dir := c.dir
	var missing []string
	for _, key := range keys {
		if c.days[key] == nil {
			missing = append(missing, key)
		}
	}
	c.mu.Unlock()

	loaded := map[string]*trafficDay{}
	if dir == "" {
		return loaded
	}
	for _, key := range missing {
		if day := readDayFile(filepath.Join(dir, key+dayFileExt)); day != nil {
			loaded[key] = day
		}
	}
	return loaded
}

// Query 返回指定日期区间内的汇总、趋势序列及五大维度排行（或单主域名子域名明细）。
func (c *Collector) Query(query Query) StatsResult {
	// 当 WS 未连接但配置了兜底拉取时，先补采一次当前快照
	if !c.wsConnected.Load() {
		c.mu.Lock()
		pullFn := c.pullOnceFn
		c.mu.Unlock()
		if pullFn != nil {
			pullFn()
		}
	}

	result := StatsResult{
		Series:    []StatsPoint{},
		Hosts:     []StatsItem{},
		Processes: []StatsItem{},
		Nodes:     []StatsItem{},
		Profiles:  []StatsItem{},
		Rules:     []StatsItem{},
	}

	days := expandDays(query.Start, query.End)
	loaded := c.loadMissingDays(days)

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.dir != "" {
		if keys := listTrafficDays(c.dir); len(keys) > 0 {
			result.Since = keys[0]
		}
	}
	for key, day := range c.days {
		if day.Total.sum() > 0 && (result.Since == "" || key < result.Since) {
			result.Since = key
		}
	}
	if len(days) == 0 {
		return result
	}

	dayOf := func(key string) *trafficDay {
		if day := c.days[key]; day != nil {
			return day
		}
		if day := loaded[key]; day != nil {
			return day
		}
		return readDayFile(filepath.Join(c.dir, key+dayFileExt))
	}

	if query.Host != "" {
		return queryHostDetail(result, days, query.Host, dayOf)
	}

	top := query.Top
	if top <= 0 {
		top = defaultQueryTop
	}

	hosts := map[string]*trafficAggregate{}
	processes := map[string]*trafficAggregate{}
	nodes := map[string]*trafficAggregate{}
	profiles := map[string]*trafficAggregate{}
	rules := map[string]*trafficAggregate{}

	for _, key := range days {
		day := dayOf(key)
		if day == nil {
			if len(days) > 1 {
				result.Series = append(result.Series, StatsPoint{Label: key})
			}
			continue
		}
		result.Up += day.Total[0]
		result.Down += day.Total[1]
		result.ProxyUp += day.Proxy[0]
		result.ProxyDown += day.Proxy[1]
		if len(days) > 1 {
			result.Series = append(result.Series, StatsPoint{
				Label: key,
				Up:    day.Total[0],
				Down:  day.Total[1],
			})
		}
		mergeEntries(hosts, day.Hosts)
		mergeEntries(processes, day.Processes)
		mergeEntries(nodes, day.Nodes)
		mergeEntries(profiles, day.Profiles)
		mergeEntries(rules, day.Rules)
		for _, entry := range day.Rules {
			result.RuleHits += entry.Hits
		}
	}

	if len(days) == 1 {
		day := dayOf(days[0])
		for hour := range 24 {
			point := StatsPoint{Label: strconv.Itoa(hour)}
			if day != nil {
				point.Up, point.Down = day.Hours[hour][0], day.Hours[hour][1]
			}
			result.Series = append(result.Series, point)
		}
	}

	result.Hosts = topItems(hosts, top, 0, aggTraffic)
	result.Processes = topItems(processes, top, 0, aggTraffic)
	result.Nodes = topItems(nodes, top, 0, aggTraffic)
	result.Profiles = topItems(profiles, top, 0, aggTraffic)
	result.Rules = topItems(rules, top, 0, aggHits)
	return result
}

func queryHostDetail(result StatsResult, days []string, host string, dayOf func(string) *trafficDay) StatsResult {
	aggs := map[string]*trafficAggregate{}
	for _, key := range days {
		var entry *trafficEntry
		if day := dayOf(key); day != nil {
			entry = day.Hosts[host]
		}
		if entry != nil {
			mergeEntries(aggs, map[string]*trafficEntry{host: entry})
		}
		if len(days) > 1 {
			point := StatsPoint{Label: key}
			if entry != nil {
				point.Up, point.Down = entry.Traffic[0], entry.Traffic[1]
			}
			result.Series = append(result.Series, point)
		} else {
			for hour := range 24 {
				result.Series = append(result.Series, StatsPoint{Label: strconv.Itoa(hour)})
			}
		}
	}
	if agg := aggs[host]; agg != nil {
		result.Up, result.Down = agg.traffic[0], agg.traffic[1]
	}
	result.Hosts = topItems(aggs, 1, 50, aggTraffic)
	return result
}
