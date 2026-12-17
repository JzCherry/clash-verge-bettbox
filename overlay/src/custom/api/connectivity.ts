import { getToolboxInfo, toolboxFetchJson } from './toolbox'

export type PlatformCategory = 'ai' | 'streaming' | 'service' | 'cn_hk'
export type UnlockStatus =
  | 'pending'
  | 'unlocked'
  | 'originals'
  | 'restricted'
  | 'unsupported'
  | 'failed'

export interface PlatformMeta {
  id: string
  name: string
  category: PlatformCategory
  enabled: boolean
  builtin: boolean
  url?: string
}

export interface PlatformResult {
  platform_id: string
  name: string
  category: PlatformCategory
  status: UnlockStatus
  region?: string
  detail?: string
  latency_ms: number
  checked_at?: string
}

export interface SingleConnectivityState {
  run_id: number
  running: boolean
  proxy: string
  total: number
  completed: number
  results: PlatformResult[]
  error?: string
}

export interface NodeBatchRow {
  proxy: string
  done: boolean
  results: Record<string, PlatformResult>
  error?: string
}

export interface BatchConnectivityState {
  run_id: number
  running: boolean
  total_nodes: number
  completed_nodes: number
  platforms: string[]
  rows: NodeBatchRow[]
  error?: string
}

export async function fetchConnectivityPlatforms(): Promise<{
  ok: boolean
  platforms: PlatformMeta[]
}> {
  return toolboxFetchJson<{ ok: boolean; platforms: PlatformMeta[] }>(
    '/api/connectivity/platforms',
  )
}

export async function saveConnectivityPlatforms(platforms: PlatformMeta[]): Promise<{
  ok: boolean
  platforms: PlatformMeta[]
  error?: string
}> {
  return toolboxFetchJson<{ ok: boolean; platforms: PlatformMeta[]; error?: string }>(
    '/api/connectivity/platforms',
    {
      method: 'PUT',
      body: JSON.stringify({ platforms }),
    },
  )
}

export async function resetConnectivityPlatforms(): Promise<{
  ok: boolean
  platforms: PlatformMeta[]
  error?: string
}> {
  return toolboxFetchJson<{ ok: boolean; platforms: PlatformMeta[]; error?: string }>(
    '/api/connectivity/platforms/reset',
    {
      method: 'POST',
    },
  )
}

export async function checkConnectivityOnce(
  proxy: string,
  platforms?: string[],
): Promise<{ ok: boolean; results: PlatformResult[]; error?: string }> {
  return toolboxFetchJson<{ ok: boolean; results: PlatformResult[]; error?: string }>(
    '/api/connectivity/check',
    {
      method: 'POST',
      body: JSON.stringify({ proxy, platforms }),
    },
  )
}

export async function startSingleConnectivity(
  proxy: string,
  platforms?: string[],
): Promise<{ ok: boolean; state: SingleConnectivityState }> {
  return toolboxFetchJson<{ ok: boolean; state: SingleConnectivityState }>(
    '/api/connectivity/single/start',
    {
      method: 'POST',
      body: JSON.stringify({ proxy, platforms }),
    },
  )
}

export async function cancelSingleConnectivity(): Promise<{ ok: boolean; cancelled: boolean }> {
  return toolboxFetchJson<{ ok: boolean; cancelled: boolean }>(
    '/api/connectivity/single/cancel',
    { method: 'POST' },
  )
}

export async function fetchSingleConnectivityStatus(): Promise<SingleConnectivityState> {
  return toolboxFetchJson<SingleConnectivityState>('/api/connectivity/single/status')
}

export async function startBatchConnectivity(params: {
  proxies: string[]
  platforms?: string[]
  concurrency?: number
}): Promise<{ ok: boolean; state: BatchConnectivityState }> {
  return toolboxFetchJson<{ ok: boolean; state: BatchConnectivityState }>(
    '/api/connectivity/batch/start',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  )
}

export async function cancelBatchConnectivity(): Promise<{ ok: boolean; cancelled: boolean }> {
  return toolboxFetchJson<{ ok: boolean; cancelled: boolean }>(
    '/api/connectivity/batch/cancel',
    { method: 'POST' },
  )
}

export async function fetchBatchConnectivityStatus(): Promise<BatchConnectivityState> {
  return toolboxFetchJson<BatchConnectivityState>('/api/connectivity/batch/status')
}

function subscribeSSE<T>(endpoint: string, onMessage: (data: T) => void): () => void {
  let closed = false
  let source: EventSource | null = null

  void getToolboxInfo()
    .then((info) => {
      if (closed || !info.running || !info.port) return
      const sep = endpoint.includes('?') ? '&' : '?'
      const url = `http://127.0.0.1:${info.port}${endpoint}${sep}token=${encodeURIComponent(info.token)}`
      source = new EventSource(url)
      source.onmessage = (event) => {
        if (closed) return
        try {
          onMessage(JSON.parse(event.data) as T)
        } catch {
          // ignore malformed event
        }
      }
    })
    .catch(() => {})

  return () => {
    closed = true
    if (source) {
      source.close()
      source = null
    }
  }
}

export function subscribeSingleConnectivityStream(
  onState: (st: SingleConnectivityState) => void,
): () => void {
  return subscribeSSE<SingleConnectivityState>('/api/connectivity/single/stream', onState)
}

export function subscribeBatchConnectivityStream(
  onState: (st: BatchConnectivityState) => void,
): () => void {
  return subscribeSSE<BatchConnectivityState>('/api/connectivity/batch/stream', onState)
}
