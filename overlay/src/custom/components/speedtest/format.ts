import type { SpeedTestServerInfo } from '@/custom/api/speedtest'

export const GAUGE_MARKS = [0, 5, 10, 50, 100, 250, 500, 750, 1000]

export function formatSpeedValue(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0.0'
  const mbps = bps / 1e6
  if (mbps >= 1000) return (mbps / 1000).toFixed(2)
  return mbps.toString() === 'NaN' ? '0.0' : mbps.toFixed(1)
}

export function formatSpeedUnit(bps: number): string {
  return bps / 1e6 >= 1000 ? 'Gbps' : 'Mbps'
}

export function formatSpeedFull(bps: number): string {
  if (bps < 0) return '-'
  return `${formatSpeedValue(bps)} ${formatSpeedUnit(bps)}`
}

export function gaugeProgressFromBps(bps: number): number {
  const mbps = Math.max(0, bps / 1e6)
  if (mbps <= 0) return 0
  const last = GAUGE_MARKS.length - 1
  if (mbps >= GAUGE_MARKS[last]) return 1
  for (let i = 0; i < last; i++) {
    const lo = GAUGE_MARKS[i]
    const hi = GAUGE_MARKS[i + 1]
    if (mbps <= hi) {
      const local = (mbps - lo) / (hi - lo)
      return (i + local) / last
    }
  }
  return 1
}

export function countryCodeToEmoji(code?: string): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return ''
  const upper = code.toUpperCase()
  const base = 0x1f1e6 - 65
  return String.fromCodePoint(upper.charCodeAt(0) + base, upper.charCodeAt(1) + base)
}

export function formatServerLabel(server: SpeedTestServerInfo | undefined, providerName: string): string {
  if (!server) return providerName
  const parts: string[] = []
  const cc = server.country?.toUpperCase() ?? ''
  if (/^[A-Z]{2}$/.test(cc) && cc !== 'XX') {
    parts.push(`${countryCodeToEmoji(cc)} ${cc}`)
  } else if (server.country) {
    parts.push(server.country)
  }
  if (server.city) parts.push(server.city)
  if (server.colo) parts.push(server.colo)
  if (server.sponsor) parts.push(server.sponsor)
  if (providerName) parts.push(providerName)
  return parts.join(' · ')
}
