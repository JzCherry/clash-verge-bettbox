import { toolboxFetchJson } from './toolbox'

export type RiskLevel = 'low' | 'medium' | 'high' | 'very_high'

export interface IPInfo {
  ip: string
  country_code: string
  country: string
  region: string
  city: string
  isp: string
  org: string
  asn: string
  timezone: string
  source: string
}

export interface RiskInfo {
  ip: string
  score: number
  level: RiskLevel
  risk_text: string
  is_proxy: boolean
  is_vpn: boolean
  is_datacenter: boolean
  is_tor: boolean
  hostname?: string
  asn?: string
  isp?: string
  organization?: string
  source: string
  checked_at: string
  cached: boolean
}

export interface IPCheckResult {
  info?: IPInfo
  risk?: RiskInfo
  error?: string
}

export async function fetchIPAndRisk(params?: {
  proxy?: string
  risk?: boolean
  force?: boolean
}): Promise<IPCheckResult> {
  const sp = new URLSearchParams()
  if (params?.proxy) sp.set('proxy', params.proxy)
  sp.set('risk', params?.risk === false ? '0' : '1')
  sp.set('force', params?.force ? '1' : '0')
  return toolboxFetchJson<IPCheckResult>(`/api/ip/info?${sp.toString()}`)
}

export async function refreshIPRisk(
  ip: string,
  proxy = '',
  force = true,
): Promise<{ ok: boolean; risk?: RiskInfo; error?: string }> {
  const sp = new URLSearchParams({ ip, proxy, force: force ? '1' : '0' })
  return toolboxFetchJson<{ ok: boolean; risk?: RiskInfo; error?: string }>(
    `/api/ip/risk?${sp.toString()}`,
  )
}
