import { getToolboxInfo, toolboxFetchJson } from './toolbox'

export type SpeedTestProvider = 'apple' | 'cloudflare' | 'speedtest'
export type SpeedTestProtocol = 'h1' | 'h2' | 'h3'
export type SpeedTestPhase = 'connecting' | 'latency' | 'packetloss' | 'download' | 'upload' | 'done'
export type PacketLossTarget = 'auto' | 'cloudflare' | 'google' | 'miwifi'
export type PacketLossMode = 'udp' | 'http'
export type PacketLossGrade = 'excellent' | 'good' | 'fair' | 'poor'
export type PacketSampleStatus = 'pending' | 'ok' | 'lost' | 'ooo'

export interface OutboundGroup {
  name: string
  type: string
  now: string
  all: string[]
}

export interface OutboundNode {
  name: string
  type: string
  udp: boolean
  delay: number
  groups?: string[]
}

export interface OutboundsSnapshot {
  core_running: boolean
  mixed_port: number
  default_group?: string
  default_node?: string
  groups: OutboundGroup[]
  nodes: OutboundNode[]
}

export interface SpeedtestNetServer {
  host: string
  name: string
  cc: string
  sponsor: string
  latency: number
}

export interface SpeedTestServerInfo {
  ip: string
  country: string
  city: string
  colo: string
  host: string
  sponsor: string
}

export interface SpeedTestOutbound {
  chains: string[]
  rule: string
  'rule-payload': string
}

export interface SpeedTestState {
  run_id: number
  running: boolean
  provider: SpeedTestProvider
  protocol: SpeedTestProtocol
  fallback: boolean
  'exit-ip': string
  streams: number
  duration: number
  phase: SpeedTestPhase
  progress: number
  speed: number
  direct: boolean
  outbound?: SpeedTestOutbound
  server?: SpeedTestServerInfo
  latency: number
  jitter: number
  'packet-loss'?: number
  'packet-loss-sent'?: number
  'packet-loss-lost'?: number
  'packet-loss-mode'?: PacketLossMode | ''
  download: number
  upload: number
  'download-peak': number
  'upload-peak': number
  'download-latency': number
  'upload-latency': number
  rpm: number
  bytes: number
  error: string
  error_detail?: string
}

export interface SpeedTestSettings {
  provider: SpeedTestProvider
  protocol: SpeedTestProtocol
  duration: number
  multi_thread: boolean
  packet_loss?: boolean
  'use-system-dns': boolean
  server?: SpeedtestNetServer | null
}

export interface SpeedTestParams {
  provider: SpeedTestProvider
  lang?: string
  proxy: string
  duration: number
  protocol: SpeedTestProtocol
  streams: number
  packet_loss?: boolean
  'use-system-dns'?: boolean
  server?: SpeedtestNetServer | null
}

export interface PacketSample {
  seq: number
  status: PacketSampleStatus
  rtt: number
}

export interface PacketLossParams {
  proxy: string
  count: number
  interval_ms: number
  timeout_ms: number
  target: PacketLossTarget
}

export interface PacketLossState {
  run_id: number
  running: boolean
  phase: 'connecting' | 'probing' | 'done'
  progress: number
  direct: boolean
  outbound?: SpeedTestOutbound
  mode: PacketLossMode | ''
  fallback: boolean
  fallback_reason?: 'udp_unsupported' | 'udp_unreachable' | ''
  target: string
  target_label?: string
  mapped_addr?: string
  count: number
  interval_ms: number
  timeout_ms: number
  sent: number
  received: number
  lost: number
  out_of_order: number
  duplicate: number
  loss_rate: number
  min_rtt: number
  avg_rtt: number
  max_rtt: number
  p95_rtt: number
  jitter: number
  grade?: PacketLossGrade | ''
  packets: PacketSample[]
  error: string
  error_detail?: string
}

export interface SpeedTestRecord {
  time: number
  proxy: string
  result: SpeedTestState
}

export async function fetchOutbounds(): Promise<OutboundsSnapshot> {
  return toolboxFetchJson<OutboundsSnapshot>('/api/proxies')
}

export async function startSpeedTest(
  params: SpeedTestParams,
): Promise<{ ok: boolean; run_id: number; state: SpeedTestState }> {
  return toolboxFetchJson<{ ok: boolean; run_id: number; state: SpeedTestState }>(
    '/api/speedtest/start',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  )
}

export async function cancelSpeedTest(): Promise<{ ok: boolean; cancelled: boolean }> {
  return toolboxFetchJson<{ ok: boolean; cancelled: boolean }>('/api/speedtest/cancel', {
    method: 'POST',
  })
}

export async function fetchSpeedTestStatus(): Promise<SpeedTestState> {
  return toolboxFetchJson<SpeedTestState>('/api/speedtest/status')
}

export async function fetchSpeedTestServers(
  proxy: string,
  search = '',
): Promise<{ ok: boolean; servers: SpeedtestNetServer[]; error?: string }> {
  const sp = new URLSearchParams({ proxy, search })
  return toolboxFetchJson<{ ok: boolean; servers: SpeedtestNetServer[]; error?: string }>(
    `/api/speedtest/servers?${sp.toString()}`,
  )
}

export async function fetchSpeedTestSettings(): Promise<{ settings: SpeedTestSettings }> {
  return toolboxFetchJson<{ settings: SpeedTestSettings }>('/api/speedtest/settings')
}

export async function updateSpeedTestSettings(
  settings: SpeedTestSettings,
): Promise<{ settings: SpeedTestSettings }> {
  return toolboxFetchJson<{ settings: SpeedTestSettings }>('/api/speedtest/settings', {
    method: 'POST',
    body: JSON.stringify(settings),
  })
}

export async function fetchSpeedTestHistory(): Promise<{ ok: boolean; records: SpeedTestRecord[] }> {
  return toolboxFetchJson<{ ok: boolean; records: SpeedTestRecord[] }>('/api/speedtest/history')
}

export async function deleteSpeedTestHistory(
  time: number,
): Promise<{ ok: boolean; records: SpeedTestRecord[] }> {
  return toolboxFetchJson<{ ok: boolean; records: SpeedTestRecord[] }>(
    `/api/speedtest/history?time=${encodeURIComponent(String(time))}`,
    { method: 'DELETE' },
  )
}

export async function clearSpeedTestHistory(): Promise<{ ok: boolean; records: SpeedTestRecord[] }> {
  return toolboxFetchJson<{ ok: boolean; records: SpeedTestRecord[] }>(
    '/api/speedtest/history/clear',
    { method: 'POST' },
  )
}

export function subscribeSpeedTestStream(
  onState: (state: SpeedTestState) => void,
  onError?: (err: string) => void,
): () => void {
  let closed = false
  let source: EventSource | null = null

  void getToolboxInfo()
    .then((info) => {
      if (closed || !info.running || !info.port) return
      const url = `http://127.0.0.1:${info.port}/api/speedtest/stream?token=${encodeURIComponent(info.token)}`
      source = new EventSource(url)
      source.onmessage = (event) => {
        if (closed) return
        try {
          const parsed = JSON.parse(event.data) as SpeedTestState
          onState(parsed)
        } catch {
          // ignore malformed event
        }
      }
      source.onerror = () => {
        if (!closed && onError) {
          onError('SSE stream interrupted')
        }
      }
    })
    .catch((err) => {
      if (!closed && onError) {
        onError(err instanceof Error ? err.message : String(err))
      }
    })

  return () => {
    closed = true
    if (source) {
      source.close()
      source = null
    }
  }
}

export async function startPacketLossTest(
  params: PacketLossParams,
): Promise<{ ok: boolean; run_id: number; state: PacketLossState }> {
  return toolboxFetchJson<{ ok: boolean; run_id: number; state: PacketLossState }>(
    '/api/speedtest/packetloss/start',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  )
}

export async function cancelPacketLossTest(): Promise<{ ok: boolean; cancelled: boolean }> {
  return toolboxFetchJson<{ ok: boolean; cancelled: boolean }>(
    '/api/speedtest/packetloss/cancel',
    {
      method: 'POST',
    },
  )
}

export async function fetchPacketLossStatus(): Promise<PacketLossState> {
  return toolboxFetchJson<PacketLossState>('/api/speedtest/packetloss/status')
}

export function subscribePacketLossStream(
  onState: (state: PacketLossState) => void,
  onError?: (err: string) => void,
): () => void {
  let closed = false
  let source: EventSource | null = null

  void getToolboxInfo()
    .then((info) => {
      if (closed || !info.running || !info.port) return
      const url = `http://127.0.0.1:${info.port}/api/speedtest/packetloss/stream?token=${encodeURIComponent(info.token)}`
      source = new EventSource(url)
      source.onmessage = (event) => {
        if (closed) return
        try {
          const parsed = JSON.parse(event.data) as PacketLossState
          onState(parsed)
        } catch {
          // ignore malformed event
        }
      }
      source.onerror = () => {
        if (!closed && onError) {
          onError('SSE stream interrupted')
        }
      }
    })
    .catch((err) => {
      if (!closed && onError) {
        onError(err instanceof Error ? err.message : String(err))
      }
    })

  return () => {
    closed = true
    if (source) {
      source.close()
      source = null
    }
  }
}
