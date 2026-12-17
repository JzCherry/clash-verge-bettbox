export type TrafficPeriod = 'day' | 'week' | 'month'
export type TrafficRankTab = 'hosts' | 'processes' | 'nodes' | 'profiles' | 'rules'

export interface DateRange {
  start: Date
  end: Date
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function parseDayKey(key: string): Date | null {
  const parts = key.split('-')
  if (parts.length !== 3) return null
  const y = Number(parts[0])
  const m = Number(parts[1])
  const d = Number(parts[2])
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return null
  }
  return new Date(y, m - 1, d)
}

export function computeRange(period: TrafficPeriod, offset: number): DateRange {
  const now = new Date()
  if (period === 'day') {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
    return { start: day, end: day }
  }
  if (period === 'week') {
    const weekday = now.getDay() === 0 ? 7 : now.getDay()
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - (weekday - 1) - offset * 7,
    )
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)
    return { start, end }
  }
  const start = new Date(now.getFullYear(), now.getMonth() - offset, 1)
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0)
  return { start, end }
}

export function formatRangeLabel(period: TrafficPeriod, range: DateRange): string {
  if (period === 'day') {
    return formatDayKey(range.start)
  }
  if (period === 'week') {
    return `${formatDayKey(range.start).slice(5)} ~ ${formatDayKey(range.end).slice(5)}`
  }
  return formatDayKey(range.start).slice(0, 7)
}

export function formatBytesParts(bytes: number): { value: string; unit: string } {
  const safe = Math.max(0, bytes)
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  if (safe < 1024) {
    return { value: String(Math.round(safe)), unit: 'B' }
  }
  let idx = 0
  let num = safe
  while (num >= 1024 && idx < units.length - 1) {
    num /= 1024
    idx += 1
  }
  const digits = num >= 100 ? 0 : num >= 10 ? 1 : 2
  return { value: num.toFixed(digits), unit: units[idx] }
}

export function formatBytes(bytes: number): string {
  const { value, unit } = formatBytesParts(bytes)
  return `${value} ${unit}`
}

export function shortSeriesLabel(label: string, period: TrafficPeriod): string {
  if (period === 'day') {
    return `${label}:00`
  }
  return label.length >= 10 ? label.slice(5) : label
}
