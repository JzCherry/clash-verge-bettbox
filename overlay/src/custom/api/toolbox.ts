import { invoke } from '@tauri-apps/api/core'

export interface CustomToolboxInfo {
  port: number
  token: string
  running: boolean
  data_dir: string
  error: string | null
}

export interface ToolboxHealthResponse {
  ok: boolean
  version: string
  data_dir: string
  started_at: string
  uptime_sec: number
  context: {
    profile: string
    clash_api: string
    clash_secret?: string
    config_path: string
    updated_at: string
  }
  modules: Record<string, string>
}

export async function getToolboxInfo(): Promise<CustomToolboxInfo> {
  return invoke<CustomToolboxInfo>('get_custom_toolbox_info')
}

export async function syncToolboxContext(): Promise<void> {
  await invoke('sync_custom_toolbox_context')
}

export async function toolboxFetchJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const info = await getToolboxInfo()
  if (!info.running || !info.port) {
    throw new Error(info.error || 'verge-toolbox sidecar is not running')
  }

  const headers = new Headers(init?.headers)
  headers.set('X-Toolbox-Token', info.token)
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const response = await fetch(`http://127.0.0.1:${info.port}${normalizedPath}`, {
    ...init,
    headers,
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Toolbox HTTP ${response.status}: ${text || response.statusText}`)
  }

  return (await response.json()) as T
}

export async function fetchToolboxHealth(): Promise<{
  info: CustomToolboxInfo
  health: ToolboxHealthResponse | null
  error: string | null
}> {
  try {
    const info = await getToolboxInfo()
    if (!info.running || !info.port) {
      return {
        info,
        health: null,
        error: info.error || 'sidecar not running',
      }
    }
    const health = await toolboxFetchJson<ToolboxHealthResponse>('/api/health')
    return { info, health, error: null }
  } catch (err) {
    return {
      info: {
        port: 0,
        token: '',
        running: false,
        data_dir: '',
        error: err instanceof Error ? err.message : String(err),
      },
      health: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
