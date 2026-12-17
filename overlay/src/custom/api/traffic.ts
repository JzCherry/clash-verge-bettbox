import { toolboxFetchJson } from './toolbox'

export interface TrafficStatsItem {
  name: string
  up: number
  down: number
  hits?: number
  path?: string
  subs?: TrafficStatsItem[]
}

export interface TrafficStatsPoint {
  label: string
  up: number
  down: number
}

export interface TrafficStatsResult {
  up: number
  down: number
  proxy_up: number
  proxy_down: number
  series: TrafficStatsPoint[]
  hosts: TrafficStatsItem[]
  processes: TrafficStatsItem[]
  nodes: TrafficStatsItem[]
  profiles: TrafficStatsItem[]
  rules: TrafficStatsItem[]
  rule_hits: number
  since: string
}

export interface TrafficSettings {
  enable: boolean
  detail: boolean
  retention_days: number
}

export interface TrafficStorageStatus {
  dir: string
  days_count: number
  total_bytes: number
  oldest_day: string
  newest_day: string
  ws_connected: boolean
  last_sample_at?: string
  last_error?: string
}

export interface TrafficSettingsResponse {
  settings: TrafficSettings
  storage: TrafficStorageStatus
}

export async function fetchTrafficStats(params: {
  start: string
  end: string
  top?: number
  host?: string
}): Promise<TrafficStatsResult> {
  const sp = new URLSearchParams({
    start: params.start,
    end: params.end,
  })
  if (params.top && params.top > 0) {
    sp.set('top', String(params.top))
  }
  if (params.host) {
    sp.set('host', params.host)
  }
  return toolboxFetchJson<TrafficStatsResult>(`/api/traffic/stats?${sp.toString()}`)
}

export async function fetchTrafficSettings(): Promise<TrafficSettingsResponse> {
  return toolboxFetchJson<TrafficSettingsResponse>('/api/traffic/settings')
}

export async function updateTrafficSettings(
  settings: TrafficSettings,
): Promise<TrafficSettingsResponse> {
  return toolboxFetchJson<TrafficSettingsResponse>('/api/traffic/settings', {
    method: 'POST',
    body: JSON.stringify(settings),
  })
}

export async function clearTrafficStats(): Promise<{ ok: boolean; storage: TrafficStorageStatus }> {
  return toolboxFetchJson<{ ok: boolean; storage: TrafficStorageStatus }>('/api/traffic/clear', {
    method: 'POST',
  })
}

export async function flushTrafficStats(): Promise<{ ok: boolean; storage: TrafficStorageStatus }> {
  return toolboxFetchJson<{ ok: boolean; storage: TrafficStorageStatus }>('/api/traffic/flush', {
    method: 'POST',
  })
}
