import type { MonitorSample } from '@/custom/api/speedtest'

export const MONITOR_SERIES_COLORS = [
  '#2563eb', // blue
  '#0891b2', // cyan
  '#d97706', // amber
  '#059669', // emerald
  '#db2777', // pink
  '#7c3aed', // violet
  '#ea580c', // orange
  '#0d9488', // teal
  '#4f46e5', // indigo
  '#65a30d', // lime
  '#e11d48', // rose
  '#0284c7', // sky
]

export function proxyColorAt(index: number): string {
  return MONITOR_SERIES_COLORS[index % MONITOR_SERIES_COLORS.length]
}

export type LossLevel = 'ok' | 'mild' | 'warn' | 'severe' | 'down'
export type HeightMode = 'smart' | 'linear'

export interface LossVisualState {
  level: LossLevel
  fill: string
  capColor?: string
  borderColor?: string
}

export interface GapInterval {
  start: number
  end: number
}

export interface DirectPoint {
  time: number
  lossRate: number
  avgRtt: number
  target?: string
  probeMode?: string
}

export interface ChartBarBucket {
  key: string
  startTime: number
  endTime: number
  centerTime: number
  count: number
  peakLoss: number
  avgLoss: number
  avgRtt: number
  p95Rtt: number
  jitter: number
  sent: number
  received: number
  lost: number
  outOfOrder: number
  burstVerified: boolean
  representative: MonitorSample
  hasDirect: boolean
  directLossRate: number
  directAvgRtt: number
}

export interface DirectBarBucket {
  key: string
  startTime: number
  endTime: number
  centerTime: number
  count: number
  peakLoss: number
  avgLoss: number
  avgRtt: number
  representative: DirectPoint
}

export interface TimeTick {
  x: number
  text: string
  anchor: 'start' | 'middle' | 'end'
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function fmtShortTime(ts: number, spanHours: number, includeSec = false): string {
  const d = new Date(ts)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (includeSec) return `${hm}:${pad2(d.getSeconds())}`
  if (spanHours > 30) return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
  return hm
}

export function fmtDateTime(ts: number, includeSec = false): string {
  const d = new Date(ts)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return `${d.getMonth() + 1}/${d.getDate()} ${includeSec ? `${hm}:${pad2(d.getSeconds())}` : hm}`
}

export function fmtDuration(ms: number): string {
  if (ms < 90_000) {
    return `${Math.max(1, Math.round(ms / 1000))}s`
  }
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function niceCeilLoss(val: number): number {
  const steps = [5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100]
  for (const s of steps) {
    if (val <= s) return s
  }
  return 100
}

export function calcMedian(arr: number[]): number {
  if (!arr.length) return 0
  const s = arr.slice().sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid]
}

export function shortTargetLabel(target?: string): string {
  if (!target) return ''
  const lower = target.toLowerCase()
  if (lower.includes('miwifi')) return 'miwifi'
  if (lower.includes('bilibili')) return 'bilibili'
  if (lower.includes('stun.qq')) return 'qq'
  if (lower.includes('miui')) return 'miui'
  if (lower.includes('hicloud')) return 'huawei'
  if (lower.includes('vivo')) return 'vivo'
  if (lower.includes('youtube')) return 'youtube'
  if (lower.includes('github')) return 'github'
  if (lower.includes('openai')) return 'openai'
  if (lower.includes('cloudflare')) return 'cloudflare'
  if (lower.includes('google') || lower.includes('gstatic')) return 'google'
  return target.replace(/^https?:\/\//, '').split('/')[0].split(':')[0]
}

/**
 * 5 档健康状态色彩语义（参考 Uptime Kuma 心跳柱与 Grafana Status History）
 */
export function getLossVisualState(
  lossRate: number,
  alertThreshold: number,
  isDark: boolean,
): LossVisualState {
  if (lossRate <= 0) {
    return {
      level: 'ok',
      fill: isDark ? '#34d399' : '#10b981',
    }
  }
  if (lossRate <= alertThreshold) {
    return {
      level: 'mild',
      fill: isDark ? '#fbbf24' : '#f59e0b',
    }
  }
  if (lossRate <= 20) {
    return {
      level: 'warn',
      fill: isDark ? '#fb923c' : '#f97316',
    }
  }
  if (lossRate < 100) {
    return {
      level: 'severe',
      fill: isDark ? '#f87171' : '#ef4444',
    }
  }
  return {
    level: 'down',
    fill: isDark ? '#e11d48' : '#b91c1c',
    capColor: isDark ? '#fda4af' : '#fca5a5',
  }
}

export function lossPaletteLegend(isDark: boolean) {
  return {
    ok: isDark ? '#34d399' : '#10b981',
    mild: isDark ? '#fbbf24' : '#f59e0b',
    warn: isDark ? '#fb923c' : '#f97316',
    severe: isDark ? '#f87171' : '#ef4444',
    down: isDark ? '#e11d48' : '#b91c1c',
    downCap: isDark ? '#fda4af' : '#fca5a5',
  }
}

/**
 * 智能感知高度 / 线性高度映射：
 * - smart: 0% 保留 0.14 底座高度以区分健康样本与中断留白；>0% 使用 0.55 次幂提升 1%~5% 低丢包辨识度
 * - linear: 按真实比例映射
 */
export function lossHeightRatio(
  lossRate: number,
  maxLoss: number,
  mode: HeightMode,
): number {
  const safeMax = Math.max(1, maxLoss)
  if (lossRate <= 0) {
    return mode === 'smart' ? 0.14 : 0.08
  }
  const normalized = Math.min(1, Math.max(0, lossRate / safeMax))
  if (mode === 'smart') {
    return 0.22 + 0.78 * Math.pow(normalized, 0.55)
  }
  return Math.max(0.12, normalized)
}

export function detectGaps(sortedTimes: number[]): GapInterval[] {
  const uniqueTimes: number[] = []
  for (const t of sortedTimes) {
    if (!uniqueTimes.length || t - uniqueTimes[uniqueTimes.length - 1] > 2000) {
      uniqueTimes.push(t)
    }
  }
  if (uniqueTimes.length < 2) return []
  const deltas: number[] = []
  for (let i = 1; i < uniqueTimes.length; i++) {
    deltas.push(uniqueTimes[i] - uniqueTimes[i - 1])
  }
  const medianGap = calcMedian(deltas) || 5 * 60_000
  const gapLimit = Math.max(medianGap * 2.8, 25 * 60_000)
  const gaps: GapInterval[] = []
  for (let i = 1; i < uniqueTimes.length; i++) {
    if (uniqueTimes[i] - uniqueTimes[i - 1] > gapLimit) {
      gaps.push({ start: uniqueTimes[i - 1], end: uniqueTimes[i] })
    }
  }
  return gaps
}

export function buildSegmentedPath(points: Array<{ x: number; y: number } | null>): string {
  let d = ''
  let open = false
  for (const p of points) {
    if (!p) {
      open = false
      continue
    }
    d += open ? ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}` : `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`
    open = true
  }
  return d
}

export function buildTimeTicks(
  minT: number,
  maxT: number,
  padL: number,
  drawW: number,
  spanHours: number,
): TimeTick[] {
  const approxCount = Math.max(2, Math.min(7, Math.floor(drawW / 92)))
  const includeSec = spanHours < 0.75
  const ticks: TimeTick[] = []
  let lastLabel = ''
  for (let i = 0; i <= approxCount; i++) {
    const frac = i / approxCount
    const t = minT + frac * (maxT - minT)
    const x = padL + frac * drawW
    const text = fmtShortTime(t, spanHours, includeSec)
    if (text === lastLabel && i < approxCount) continue
    lastLabel = text
    ticks.push({
      x,
      text,
      anchor: i === 0 ? 'start' : i === approxCount ? 'end' : 'middle',
    })
  }
  if (ticks.length >= 2) {
    const last = ticks[ticks.length - 1]
    const prev = ticks[ticks.length - 2]
    if (last.x - prev.x < 60) {
      ticks.splice(ticks.length - 2, 1)
    }
  }
  return ticks
}

export function clampZoomWindow(
  start: number,
  end: number,
  minT: number,
  maxT: number,
  minSpanMs: number,
): [number, number] | null {
  const fullSpan = Math.max(1, maxT - minT)
  const clampedMinSpan = Math.min(fullSpan, Math.max(10_000, minSpanMs))
  let s = Math.min(start, end)
  let e = Math.max(start, end)
  let span = e - s

  if (span >= fullSpan * 0.992) {
    return null
  }
  if (span < clampedMinSpan) {
    const center = (s + e) / 2
    s = center - clampedMinSpan / 2
    e = center + clampedMinSpan / 2
    span = clampedMinSpan
  }
  if (s < minT) {
    s = minT
    e = minT + span
  }
  if (e > maxT) {
    e = maxT
    s = maxT - span
  }
  if (s <= minT && e >= maxT) {
    return null
  }
  return [Math.max(minT, s), Math.min(maxT, e)]
}

export function zoomWindowAtAnchor(
  curStart: number,
  curEnd: number,
  minT: number,
  maxT: number,
  anchorRatio: number,
  factor: number,
  minSpanMs: number,
): [number, number] | null {
  const clampedRatio = Math.max(0, Math.min(1, anchorRatio))
  const curSpan = Math.max(1, curEnd - curStart)
  const fullSpan = Math.max(1, maxT - minT)
  const newSpan = Math.max(minSpanMs, Math.min(fullSpan, curSpan * factor))
  const anchorTime = curStart + curSpan * clampedRatio
  const nextStart = anchorTime - newSpan * clampedRatio
  const nextEnd = nextStart + newSpan
  return clampZoomWindow(nextStart, nextEnd, minT, maxT, minSpanMs)
}

/**
 * 自适应分桶（峰值保真）：
 * 样本数不超过画布舒适柱数 maxBars 时 1:1 展示；超出时按时间等分聚合，保留峰值丢包与有效延迟均值
 */
export function bucketizeSeries(
  items: MonitorSample[],
  viewStart: number,
  viewEnd: number,
  maxBars: number,
): ChartBarBucket[] {
  if (!items.length) return []
  const safeMaxBars = Math.max(12, Math.floor(maxBars))
  const inView = items.filter((s) => s.time >= viewStart && s.time <= viewEnd)
  if (!inView.length) return []

  if (inView.length <= safeMaxBars) {
    return inView.map((s, idx) => ({
      key: s.id || `${s.proxy}-${s.time}-${idx}`,
      startTime: s.time,
      endTime: s.time,
      centerTime: s.time,
      count: 1,
      peakLoss: s.loss_rate,
      avgLoss: s.loss_rate,
      avgRtt: s.avg_rtt > 0 ? s.avg_rtt : 0,
      p95Rtt: s.p95_rtt > 0 ? s.p95_rtt : 0,
      jitter: s.jitter > 0 ? s.jitter : 0,
      sent: s.sent,
      received: s.received,
      lost: s.lost,
      outOfOrder: s.out_of_order,
      burstVerified: Boolean(s.burst_verified),
      representative: s,
      hasDirect: Boolean(s.has_direct),
      directLossRate: s.direct_loss_rate ?? 0,
      directAvgRtt: s.direct_avg_rtt ?? 0,
    }))
  }

  const span = Math.max(1, viewEnd - viewStart)
  const bucketMs = span / safeMaxBars
  const bins = new Map<number, MonitorSample[]>()
  for (const s of inView) {
    const rawIdx = Math.floor((s.time - viewStart) / bucketMs)
    const idx = Math.max(0, Math.min(safeMaxBars - 1, rawIdx))
    let arr = bins.get(idx)
    if (!arr) {
      arr = []
      bins.set(idx, arr)
    }
    arr.push(s)
  }

  const out: ChartBarBucket[] = []
  const sortedKeys = Array.from(bins.keys()).sort((a, b) => a - b)
  for (const k of sortedKeys) {
    const group = bins.get(k)
    if (!group || !group.length) continue
    let peakLoss = -1
    let sumLoss = 0
    let sumRtt = 0
    let rttCount = 0
    let maxP95 = 0
    let sumJitter = 0
    let jitterCount = 0
    let sent = 0
    let received = 0
    let lost = 0
    let outOfOrder = 0
    let burstVerified = false
    let rep = group[0]
    let directCount = 0
    let directLossMax = 0
    let directRttSum = 0
    let directRttCount = 0

    for (const s of group) {
      sumLoss += s.loss_rate
      if (s.loss_rate > peakLoss || (s.loss_rate === peakLoss && s.time > rep.time)) {
        peakLoss = s.loss_rate
        rep = s
      }
      if (s.avg_rtt > 0) {
        sumRtt += s.avg_rtt
        rttCount++
      }
      if (s.p95_rtt > maxP95) maxP95 = s.p95_rtt
      if (s.jitter > 0) {
        sumJitter += s.jitter
        jitterCount++
      }
      sent += s.sent
      received += s.received
      lost += s.lost
      outOfOrder += s.out_of_order
      if (s.burst_verified) burstVerified = true
      if (s.has_direct) {
        directCount++
        if ((s.direct_loss_rate ?? 0) > directLossMax) directLossMax = s.direct_loss_rate ?? 0
        if ((s.direct_avg_rtt ?? 0) > 0) {
          directRttSum += s.direct_avg_rtt ?? 0
          directRttCount++
        }
      }
    }

    const startTime = group[0].time
    const endTime = group[group.length - 1].time
    const centerTime = viewStart + (k + 0.5) * bucketMs

    out.push({
      key: `b-${k}-${startTime}`,
      startTime,
      endTime,
      centerTime,
      count: group.length,
      peakLoss: Math.max(0, peakLoss),
      avgLoss: sumLoss / group.length,
      avgRtt: rttCount > 0 ? sumRtt / rttCount : 0,
      p95Rtt: maxP95,
      jitter: jitterCount > 0 ? sumJitter / jitterCount : 0,
      sent,
      received,
      lost,
      outOfOrder,
      burstVerified,
      representative: rep,
      hasDirect: directCount > 0,
      directLossRate: directLossMax,
      directAvgRtt: directRttCount > 0 ? directRttSum / directRttCount : 0,
    })
  }
  return out
}

export function extractDirectBaseline(sortedSamples: MonitorSample[]): DirectPoint[] {
  const out: DirectPoint[] = []
  for (const s of sortedSamples) {
    if (!s.has_direct) continue
    const last = out[out.length - 1]
    if (!last || s.time - last.time > 2000) {
      out.push({
        time: s.time,
        lossRate: s.direct_loss_rate ?? 0,
        avgRtt: s.direct_avg_rtt ?? 0,
        target: s.direct_target,
        probeMode: s.direct_probe_mode,
      })
    } else if ((s.direct_loss_rate ?? 0) > last.lossRate) {
      last.lossRate = s.direct_loss_rate ?? 0
    }
  }
  return out
}

export function bucketizeDirect(
  points: DirectPoint[],
  viewStart: number,
  viewEnd: number,
  maxBars: number,
): DirectBarBucket[] {
  if (!points.length) return []
  const safeMaxBars = Math.max(12, Math.floor(maxBars))
  const inView = points.filter((p) => p.time >= viewStart && p.time <= viewEnd)
  if (!inView.length) return []

  if (inView.length <= safeMaxBars) {
    return inView.map((p, idx) => ({
      key: `d-${p.time}-${idx}`,
      startTime: p.time,
      endTime: p.time,
      centerTime: p.time,
      count: 1,
      peakLoss: p.lossRate,
      avgLoss: p.lossRate,
      avgRtt: p.avgRtt > 0 ? p.avgRtt : 0,
      representative: p,
    }))
  }

  const span = Math.max(1, viewEnd - viewStart)
  const bucketMs = span / safeMaxBars
  const bins = new Map<number, DirectPoint[]>()
  for (const p of inView) {
    const rawIdx = Math.floor((p.time - viewStart) / bucketMs)
    const idx = Math.max(0, Math.min(safeMaxBars - 1, rawIdx))
    let arr = bins.get(idx)
    if (!arr) {
      arr = []
      bins.set(idx, arr)
    }
    arr.push(p)
  }

  const out: DirectBarBucket[] = []
  const sortedKeys = Array.from(bins.keys()).sort((a, b) => a - b)
  for (const k of sortedKeys) {
    const group = bins.get(k)
    if (!group || !group.length) continue
    let peakLoss = 0
    let sumLoss = 0
    let sumRtt = 0
    let rttCount = 0
    let rep = group[0]
    for (const p of group) {
      sumLoss += p.lossRate
      if (p.lossRate >= peakLoss) {
        peakLoss = p.lossRate
        rep = p
      }
      if (p.avgRtt > 0) {
        sumRtt += p.avgRtt
        rttCount++
      }
    }
    out.push({
      key: `db-${k}-${group[0].time}`,
      startTime: group[0].time,
      endTime: group[group.length - 1].time,
      centerTime: viewStart + (k + 0.5) * bucketMs,
      count: group.length,
      peakLoss,
      avgLoss: sumLoss / group.length,
      avgRtt: rttCount > 0 ? sumRtt / rttCount : 0,
      representative: rep,
    })
  }
  return out
}

export function calcValidAvgRtt(items: MonitorSample[]): number {
  let sum = 0
  let count = 0
  for (const s of items) {
    if (s.avg_rtt > 0) {
      sum += s.avg_rtt
      count++
    }
  }
  return count > 0 ? sum / count : 0
}
