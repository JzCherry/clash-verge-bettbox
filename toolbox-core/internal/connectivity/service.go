package connectivity

import (
	"context"
	"net"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"

	"verge-toolbox/internal/nodeproxy"
)

const (
	singleConcurrency      = 6
	defaultBatchConcurrent = 4
	maxBatchConcurrent     = 8
)

// Service 管理单节点与多节点批量连通性测试及 SSE 状态广播。
type Service struct {
	proxyMgr *nodeproxy.Manager
	catalog  []platformDef
	byID     map[string]platformDef

	singleMu     sync.Mutex
	singleCancel context.CancelFunc
	singleSeq    uint64
	singleState  SingleState
	singleSubs   map[uint64]chan SingleState
	singleSubSeq uint64

	batchMu     sync.Mutex
	batchCancel context.CancelFunc
	batchSeq    uint64
	batchState  BatchState
	batchSubs   map[uint64]chan BatchState
	batchSubSeq uint64
}

// NewService 创建连通性测试服务。
func NewService(proxyMgr *nodeproxy.Manager) *Service {
	cat := platformCatalog()
	byID := make(map[string]platformDef, len(cat))
	for _, def := range cat {
		byID[def.meta.ID] = def
	}
	return &Service{
		proxyMgr:   proxyMgr,
		catalog:    cat,
		byID:       byID,
		singleSubs: map[uint64]chan SingleState{},
		batchSubs:  map[uint64]chan BatchState{},
		singleState: SingleState{
			Results: []PlatformResult{},
		},
		batchState: BatchState{
			Platforms: []string{},
			Rows:      []NodeBatchRow{},
		},
	}
}

// Platforms 返回全部受支持平台的元数据清单。
func (s *Service) Platforms() []PlatformMeta {
	out := make([]PlatformMeta, len(s.catalog))
	for i, def := range s.catalog {
		out[i] = def.meta
	}
	return out
}

func (s *Service) resolvePlatforms(ids []string) []platformDef {
	if len(ids) == 0 {
		return slices.Clone(s.catalog)
	}
	seen := map[string]bool{}
	var selected []platformDef
	for _, id := range ids {
		if seen[id] {
			continue
		}
		if def, ok := s.byID[id]; ok {
			seen[id] = true
			selected = append(selected, def)
		}
	}
	if len(selected) == 0 {
		return slices.Clone(s.catalog)
	}
	return selected
}

func (s *Service) newClient(h *nodeproxy.DialerHandle) (*http.Client, func()) {
	tr := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return h.Dial(ctx, network, addr)
		},
		TLSHandshakeTimeout: checkTimeout,
		MaxIdleConnsPerHost: 4,
	}
	return &http.Client{Transport: tr}, tr.CloseIdleConnections
}

// CheckOnce 针对单节点同步执行一次检测（用于单个平台重测或直接调用）。
func (s *Service) CheckOnce(ctx context.Context, req SingleRunRequest) ([]PlatformResult, error) {
	defs := s.resolvePlatforms(req.Platforms)
	h, err := s.proxyMgr.ResolveDialer(ctx, req.Proxy)
	if err != nil {
		return nil, err
	}
	defer h.Close()

	client, closeIdle := s.newClient(h)
	defer closeIdle()

	results := make([]PlatformResult, len(defs))
	sem := make(chan struct{}, singleConcurrency)
	var wg sync.WaitGroup
	for i, def := range defs {
		wg.Add(1)
		go func(idx int, d platformDef) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				results[idx] = PlatformResult{
					PlatformID: d.meta.ID,
					Name:       d.meta.Name,
					Category:   d.meta.Category,
					Status:     StatusFailed,
					Detail:     "cancelled",
				}
				return
			}
			results[idx] = d.checker(ctx, client)
		}(i, def)
	}
	wg.Wait()
	return results, nil
}

func (s *Service) SingleStatus() SingleState {
	s.singleMu.Lock()
	defer s.singleMu.Unlock()
	return cloneSingleState(s.singleState)
}

func (s *Service) SubscribeSingle() (<-chan SingleState, func()) {
	ch := make(chan SingleState, 16)
	s.singleMu.Lock()
	s.singleSubSeq++
	id := s.singleSubSeq
	s.singleSubs[id] = ch
	snap := cloneSingleState(s.singleState)
	s.singleMu.Unlock()

	ch <- snap

	return ch, func() {
		s.singleMu.Lock()
		if existing, ok := s.singleSubs[id]; ok {
			delete(s.singleSubs, id)
			close(existing)
		}
		s.singleMu.Unlock()
	}
}

func (s *Service) broadcastSingle(st SingleState) {
	s.singleMu.Lock()
	s.singleState = cloneSingleState(st)
	for _, ch := range s.singleSubs {
		select {
		case ch <- cloneSingleState(st):
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- cloneSingleState(st):
			default:
			}
		}
	}
	s.singleMu.Unlock()
}

// StartSingle 异步流式执行单节点检测。
func (s *Service) StartSingle(req SingleRunRequest) SingleState {
	defs := s.resolvePlatforms(req.Platforms)
	ctx, cancel := context.WithCancel(context.Background())

	initialResults := make([]PlatformResult, len(defs))
	for i, def := range defs {
		initialResults[i] = PlatformResult{
			PlatformID: def.meta.ID,
			Name:       def.meta.Name,
			Category:   def.meta.Category,
			Status:     StatusPending,
		}
	}

	s.singleMu.Lock()
	if s.singleCancel != nil {
		s.singleCancel()
	}
	s.singleSeq++
	runID := s.singleSeq
	s.singleCancel = cancel
	st := SingleState{
		RunID:   runID,
		Running: true,
		Proxy:   req.Proxy,
		Total:   len(defs),
		Results: initialResults,
	}
	s.singleState = cloneSingleState(st)
	s.singleMu.Unlock()

	s.broadcastSingle(st)

	go func() {
		defer cancel()
		h, err := s.proxyMgr.ResolveDialer(ctx, req.Proxy)
		if err != nil {
			st.Running = false
			st.Error = err.Error()
			for i := range st.Results {
				st.Results[i].Status = StatusFailed
				st.Results[i].Detail = err.Error()
			}
			s.broadcastSingle(st)
			return
		}
		defer h.Close()

		client, closeIdle := s.newClient(h)
		defer closeIdle()

		var resMu sync.Mutex
		sem := make(chan struct{}, singleConcurrency)
		var wg sync.WaitGroup
		for i, def := range defs {
			wg.Add(1)
			go func(idx int, d platformDef) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
					defer func() { <-sem }()
				case <-ctx.Done():
					return
				}
				item := d.checker(ctx, client)
				resMu.Lock()
				st.Results[idx] = item
				st.Completed++
				snap := cloneSingleState(st)
				resMu.Unlock()
				s.broadcastSingle(snap)
			}(i, def)
		}
		wg.Wait()

		resMu.Lock()
		st.Running = false
		if ctx.Err() != nil && st.Error == "" {
			st.Error = "cancelled"
		}
		finalSnap := cloneSingleState(st)
		resMu.Unlock()
		s.broadcastSingle(finalSnap)

		s.singleMu.Lock()
		if s.singleSeq == runID {
			s.singleCancel = nil
		}
		s.singleMu.Unlock()
	}()

	return cloneSingleState(st)
}

func (s *Service) CancelSingle() bool {
	s.singleMu.Lock()
	cancel := s.singleCancel
	s.singleCancel = nil
	s.singleMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}

func (s *Service) BatchStatus() BatchState {
	s.batchMu.Lock()
	defer s.batchMu.Unlock()
	return cloneBatchState(s.batchState)
}

func (s *Service) SubscribeBatch() (<-chan BatchState, func()) {
	ch := make(chan BatchState, 16)
	s.batchMu.Lock()
	s.batchSubSeq++
	id := s.batchSubSeq
	s.batchSubs[id] = ch
	snap := cloneBatchState(s.batchState)
	s.batchMu.Unlock()

	ch <- snap

	return ch, func() {
		s.batchMu.Lock()
		if existing, ok := s.batchSubs[id]; ok {
			delete(s.batchSubs, id)
			close(existing)
		}
		s.batchMu.Unlock()
	}
}

func (s *Service) broadcastBatch(st BatchState) {
	s.batchMu.Lock()
	s.batchState = cloneBatchState(st)
	for _, ch := range s.batchSubs {
		select {
		case ch <- cloneBatchState(st):
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- cloneBatchState(st):
			default:
			}
		}
	}
	s.batchMu.Unlock()
}

// StartBatch 并发测试多个指定出站节点在多个平台上的解锁与连通性状态。
func (s *Service) StartBatch(req BatchRunRequest) BatchState {
	defs := s.resolvePlatforms(req.Platforms)
	platformIDs := make([]string, len(defs))
	for i, def := range defs {
		platformIDs[i] = def.meta.ID
	}

	concurrency := req.Concurrency
	if concurrency <= 0 {
		concurrency = defaultBatchConcurrent
	} else if concurrency > maxBatchConcurrent {
		concurrency = maxBatchConcurrent
	}

	rows := make([]NodeBatchRow, 0, len(req.Proxies))
	seenProxy := map[string]bool{}
	for _, p := range req.Proxies {
		if seenProxy[p] {
			continue
		}
		seenProxy[p] = true
		rows = append(rows, NodeBatchRow{
			Proxy:   p,
			Results: map[string]PlatformResult{},
		})
	}

	ctx, cancel := context.WithCancel(context.Background())

	s.batchMu.Lock()
	if s.batchCancel != nil {
		s.batchCancel()
	}
	s.batchSeq++
	runID := s.batchSeq
	s.batchCancel = cancel
	st := BatchState{
		RunID:      runID,
		Running:    len(rows) > 0,
		TotalNodes: len(rows),
		Platforms:  platformIDs,
		Rows:       rows,
	}
	s.batchState = cloneBatchState(st)
	s.batchMu.Unlock()

	s.broadcastBatch(st)

	if len(rows) == 0 {
		cancel()
		return cloneBatchState(st)
	}

	go func() {
		defer cancel()
		var stateMu sync.Mutex
		var completed atomic.Int32
		sem := make(chan struct{}, concurrency)
		var wg sync.WaitGroup

		for rowIdx := range rows {
			wg.Add(1)
			go func(idx int, proxyName string) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
					defer func() { <-sem }()
				case <-ctx.Done():
					return
				}

				h, err := s.proxyMgr.ResolveDialer(ctx, proxyName)
				if err != nil {
					stateMu.Lock()
					st.Rows[idx].Error = err.Error()
					st.Rows[idx].Done = true
					st.CompletedNodes = int(completed.Add(1))
					snap := cloneBatchState(st)
					stateMu.Unlock()
					s.broadcastBatch(snap)
					return
				}

				func() {
					defer h.Close()
					client, closeIdle := s.newClient(h)
					defer closeIdle()

					var platWg sync.WaitGroup
					platSem := make(chan struct{}, 4)
					for _, def := range defs {
						platWg.Add(1)
						go func(d platformDef) {
							defer platWg.Done()
							select {
							case platSem <- struct{}{}:
								defer func() { <-platSem }()
							case <-ctx.Done():
								return
							}
							res := d.checker(ctx, client)
							stateMu.Lock()
							st.Rows[idx].Results[d.meta.ID] = res
							snap := cloneBatchState(st)
							stateMu.Unlock()
							s.broadcastBatch(snap)
						}(def)
					}
					platWg.Wait()
				}()

				stateMu.Lock()
				st.Rows[idx].Done = true
				st.CompletedNodes = int(completed.Add(1))
				snap := cloneBatchState(st)
				stateMu.Unlock()
				s.broadcastBatch(snap)
			}(rowIdx, rows[rowIdx].Proxy)
		}

		wg.Wait()
		stateMu.Lock()
		st.Running = false
		if ctx.Err() != nil && st.Error == "" {
			st.Error = "cancelled"
		}
		finalSnap := cloneBatchState(st)
		stateMu.Unlock()
		s.broadcastBatch(finalSnap)

		s.batchMu.Lock()
		if s.batchSeq == runID {
			s.batchCancel = nil
		}
		s.batchMu.Unlock()
	}()

	return cloneBatchState(st)
}

func (s *Service) CancelBatch() bool {
	s.batchMu.Lock()
	cancel := s.batchCancel
	s.batchCancel = nil
	s.batchMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}

func cloneSingleState(st SingleState) SingleState {
	out := st
	out.Results = slices.Clone(st.Results)
	return out
}

func cloneBatchState(st BatchState) BatchState {
	out := st
	out.Platforms = slices.Clone(st.Platforms)
	out.Rows = make([]NodeBatchRow, len(st.Rows))
	for i, row := range st.Rows {
		rowCopy := row
		rowCopy.Results = make(map[string]PlatformResult, len(row.Results))
		for k, v := range row.Results {
			rowCopy.Results[k] = v
		}
		out.Rows[i] = rowCopy
	}
	return out
}
