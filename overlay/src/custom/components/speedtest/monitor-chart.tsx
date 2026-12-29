import { Box, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { MonitorSample } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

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

const DIRECT_LOSS_COLOR = '#9333ea' // distinct violet for domestic direct loss baseline
const DIRECT_RTT_COLOR = '#06b6d4' // cyan dashed for domestic direct RTT

export function proxyColorAt(index: number): string {
  return MONITOR_SERIES_COLORS[index % MONITOR_SERIES_COLORS.length]
}

interface MonitorChartProps {
  samples: MonitorSample[]
  nodeOrder: string[] // deterministic color ordering for nodes
  multiMode: boolean // true = multi-node compare lines; false = single-node detailed bars + P95 band
  alertThreshold: number
  hours: number
}

interface GapInterval {
  start: number
  end: number
}

interface MultiCluster {
  time: number
  items: MonitorSample[]
  directLoss?: number
  directRtt?: number
  directTarget?: string
  directProbeMode?: string
}

const PAD_L = 44
const PAD_R = 16
const LOSS_H = 168
const LOSS_PAD_T = 20
const LOSS_PAD_B = 10
const RTT_H = 132
const RTT_PAD_T = 12
const RTT_PAD_B = 26

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtShortTime(ts: number, spanHours: number, includeSec = false): string {
  const d = new Date(ts)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (includeSec) return `${hm}:${pad2(d.getSeconds())}`
  if (spanHours > 30) return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
  return hm
}

function fmtDateTime(ts: number, includeSec = false): string {
  const d = new Date(ts)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return `${d.getMonth() + 1}/${d.getDate()} ${includeSec ? `${hm}:${pad2(d.getSeconds())}` : hm}`
}

function fmtDuration(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60000))
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

function niceCeilLoss(val: number): number {
  const steps = [5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100]
  for (const s of steps) {
    if (val <= s) return s
  }
  return 100
}

function calcMedian(arr: number[]): number {
  if (!arr.length) return 0
  const s = arr.slice().sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid]
}

function shortTargetLabel(target?: string): string {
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

function buildSegmentedPath(points: Array<{ x: number; y: number } | null>): string {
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

function buildTimeTicks(
  minT: number,
  maxT: number,
  drawW: number,
  spanHours: number,
): Array<{ x: number; text: string; anchor: 'start' | 'middle' | 'end' }> {
  const approxCount = Math.max(2, Math.min(7, Math.floor(drawW / 92)))
  const ticks: Array<{ x: number; text: string; anchor: 'start' | 'middle' | 'end' }> = []
  let lastLabel = ''
  for (let i = 0; i <= approxCount; i++) {
    const frac = i / approxCount
    const t = minT + frac * (maxT - minT)
    const x = PAD_L + frac * drawW
    const text = fmtShortTime(t, spanHours)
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
    if (last.x - prev.x < 56) {
      ticks.splice(ticks.length - 2, 1)
    }
  }
  return ticks
}

export const MonitorChart = ({
  samples,
  nodeOrder,
  multiMode,
  alertThreshold,
}: MonitorChartProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()
  const uid = useId().replace(/:/g, '')
  const gapPatternLoss = `gap-loss-${uid}`
  const gapPatternRtt = `gap-rtt-${uid}`

  const stageRef = useRef<HTMLDivElement | null>(null)
  const lossWrapRef = useRef<HTMLDivElement | null>(null)
  const [chartWidth, setChartWidth] = useState(640)
  const [scaleMode, setScaleMode] = useState<'proxy-first' | 'full'>('proxy-first')
  const [hiddenSeries, setHiddenSeries] = useState<Record<string, boolean>>({})
  const [hoverInfo, setHoverInfo] = useState<{
    px: number
    py: number
    stageW: number
    stageH: number
    gap?: GapInterval
    sample?: MonitorSample
    cluster?: MultiCluster
  } | null>(null)

  useEffect(() => {
    const el = lossWrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width)
      if (w > 180) setChartWidth(w)
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [samples.length])

  const isVisible = (key: string) => !hiddenSeries[key]
  const toggleSeries = (key: string) =>
    setHiddenSeries((prev) => ({ ...prev, [key]: !prev[key] }))

  const colorByProxy = useMemo(() => {
    const map = new Map<string, string>()
    nodeOrder.forEach((name, idx) => map.set(name, proxyColorAt(idx)))
    return map
  }, [nodeOrder])

  const distinctProxies = useMemo(() => {
    const seen = new Set<string>()
    for (const s of samples) {
      if (s.proxy) seen.add(s.proxy)
    }
    return Array.from(seen).sort((a, b) => {
      const ia = nodeOrder.indexOf(a)
      const ib = nodeOrder.indexOf(b)
      if (ia >= 0 && ib >= 0) return ia - ib
      if (ia >= 0) return -1
      if (ib >= 0) return 1
      return a.localeCompare(b)
    })
  }, [samples, nodeOrder])

  const chartData = useMemo(() => {
    if (!samples.length) return null
    const sorted = samples.slice().sort((a, b) => a.time - b.time)
    const minT = sorted[0].time
    const maxT = sorted.length === 1 ? minT + 60_000 : sorted[sorted.length - 1].time
    const spanMs = Math.max(60_000, maxT - minT)
    const spanHours = spanMs / 3_600_000
    const drawW = Math.max(40, chartWidth - PAD_L - PAD_R)
    const xAt = (t: number) => PAD_L + ((t - minT) / spanMs) * drawW

    // Group unique timestamps (tolerance 2s for aligned multi-node batches)
    const uniqueTimes: number[] = []
    for (const s of sorted) {
      if (!uniqueTimes.length || s.time - uniqueTimes[uniqueTimes.length - 1] > 2000) {
        uniqueTimes.push(s.time)
      }
    }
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
    const crossesGap = (t1: number, t2: number) => gaps.some((g) => t1 <= g.start && t2 >= g.end)

    // Build clusters for multi-node hover snapping (deduplicate by proxy, keep latest sample in cluster)
    const clusters: MultiCluster[] = []
    for (const s of sorted) {
      const last = clusters[clusters.length - 1]
      if (!last || s.time - last.time > 2000) {
        clusters.push({
          time: s.time,
          items: [s],
          directLoss: s.has_direct ? (s.direct_loss_rate ?? 0) : undefined,
          directRtt: s.has_direct && (s.direct_avg_rtt ?? 0) > 0 ? s.direct_avg_rtt : undefined,
          directTarget: s.direct_target,
          directProbeMode: s.direct_probe_mode,
        })
      } else {
        const existIdx = last.items.findIndex((it) => it.proxy === s.proxy)
        if (existIdx >= 0) {
          if (s.time >= last.items[existIdx].time) {
            last.items[existIdx] = s
          }
        } else {
          last.items.push(s)
        }
        if (s.has_direct && last.directLoss === undefined) {
          last.directLoss = s.direct_loss_rate ?? 0
          last.directRtt = (s.direct_avg_rtt ?? 0) > 0 ? s.direct_avg_rtt : undefined
          last.directTarget = s.direct_target
          last.directProbeMode = s.direct_probe_mode
        }
      }
    }

    const hasDirect = sorted.some((s) => s.has_direct)
    const hasDirectRtt = sorted.some((s) => s.has_direct && (s.direct_avg_rtt ?? 0) > 0)
    const hasShortSpan = spanHours < 1.2 && uniqueTimes.length >= 2 && medianGap < 120_000

    let proxyMax = 0
    let directMax = 0
    for (const s of sorted) {
      if (multiMode && hiddenSeries[`node:${s.proxy}`]) continue
      if (s.loss_rate > proxyMax) proxyMax = s.loss_rate
      if (s.has_direct && (s.direct_loss_rate ?? 0) > directMax) {
        directMax = s.direct_loss_rate ?? 0
      }
    }
    const baseProxyCeil = niceCeilLoss(Math.max(proxyMax * 1.28, alertThreshold * 2.5, 10))
    const directVisible = isVisible('directLoss') && hasDirect
    const hasClamped = scaleMode === 'proxy-first' && directVisible && directMax > baseProxyCeil
    const maxLoss =
      scaleMode === 'full' && directVisible
        ? niceCeilLoss(Math.max(proxyMax, directMax, alertThreshold * 2, 10))
        : baseProxyCeil

    const lossDrawH = LOSS_H - LOSS_PAD_T - LOSS_PAD_B
    const yLoss = (v: number) => LOSS_PAD_T + lossDrawH - (Math.min(v, maxLoss) / maxLoss) * lossDrawH

    // Adaptive RTT Y range
    let minR = Infinity
    let maxR = -Infinity
    for (const s of sorted) {
      if (multiMode) {
        if (hiddenSeries[`node:${s.proxy}`]) continue
        if (s.avg_rtt > 0) {
          minR = Math.min(minR, s.avg_rtt)
          maxR = Math.max(maxR, s.avg_rtt)
        }
      } else {
        if (isVisible('avgRtt') && s.avg_rtt > 0) {
          minR = Math.min(minR, s.avg_rtt)
          maxR = Math.max(maxR, s.avg_rtt)
        }
        if (isVisible('p95Rtt') && s.p95_rtt > 0) {
          minR = Math.min(minR, s.p95_rtt)
          maxR = Math.max(maxR, s.p95_rtt)
        }
        if (isVisible('directRtt') && s.has_direct && (s.direct_avg_rtt ?? 0) > 0) {
          minR = Math.min(minR, s.direct_avg_rtt ?? 0)
          maxR = Math.max(maxR, s.direct_avg_rtt ?? 0)
        }
      }
    }
    if (!Number.isFinite(minR) || !Number.isFinite(maxR)) {
      minR = 0
      maxR = 100
    }
    const rSpan = Math.max(20, maxR - minR)
    const rttMin = Math.max(0, Math.floor((minR - rSpan * 0.2) / 10) * 10)
    let rttMax = Math.ceil((maxR + rSpan * 0.2) / 10) * 10
    if (rttMax - rttMin < 30) rttMax = rttMin + 30
    const rttDrawH = RTT_H - RTT_PAD_T - RTT_PAD_B
    const yRtt = (v: number) =>
      RTT_PAD_T + rttDrawH - ((Math.max(rttMin, Math.min(rttMax, v)) - rttMin) / (rttMax - rttMin)) * rttDrawH

    // Uptime strip slots
    const slotCount = Math.max(24, Math.min(72, Math.floor(drawW / 10)))
    const slotW = drawW / slotCount
    const slots = Array.from({ length: slotCount }, (_, i) => {
      const sStart = minT + (i / slotCount) * spanMs
      const sEnd = minT + ((i + 1) / slotCount) * spanMs
      let worst = -1
      for (const s of sorted) {
        if (multiMode && hiddenSeries[`node:${s.proxy}`]) continue
        const inSlot =
          i === slotCount - 1 ? s.time >= sStart && s.time <= sEnd : s.time >= sStart && s.time < sEnd
        if (inSlot && s.loss_rate > worst) worst = s.loss_rate
      }
      return { i, worst, x: PAD_L + i * slotW + 0.75, w: Math.max(1.5, slotW - 1.5) }
    })

    // Minimum pixel spacing for bar width (single mode)
    let minPxGap = drawW
    for (let i = 1; i < sorted.length; i++) {
      const g = xAt(sorted[i].time) - xAt(sorted[i - 1].time)
      if (g > 1 && g < minPxGap) minPxGap = g
    }
    const barW = sorted.length === 1 ? 16 : Math.max(3, Math.min(18, minPxGap * 0.68))

    // Peak bar labels with collision avoidance (single mode)
    const peakLabels: Array<{ cx: number; y: number; rate: number; anchor: 'start' | 'middle' | 'end' }> = []
    if (!multiMode && isVisible('proxyLoss')) {
      const candidates = sorted
        .filter((s) => s.loss_rate > alertThreshold)
        .map((s) => ({ cx: xAt(s.time), y: yLoss(s.loss_rate), rate: s.loss_rate }))
        .sort((a, b) => b.rate - a.rate)
      const chosen: typeof candidates = []
      for (const c of candidates) {
        if (chosen.every((k) => Math.abs(k.cx - c.cx) >= 48)) {
          chosen.push(c)
        }
      }
      for (const p of chosen) {
        const anchor: 'start' | 'middle' | 'end' =
          p.cx < PAD_L + 26 ? 'start' : p.cx > chartWidth - PAD_R - 26 ? 'end' : 'middle'
        peakLabels.push({ cx: p.cx, y: Math.max(LOSS_PAD_T - 4, p.y - 5), rate: p.rate, anchor })
      }
    }

    // Per-node series (multi mode)
    const nodeSeries = multiMode
      ? distinctProxies.map((proxy, idx) => {
          const items = sorted.filter((s) => s.proxy === proxy)
          const lossPts: Array<{ x: number; y: number } | null> = []
          const rttPts: Array<{ x: number; y: number } | null> = []
          items.forEach((s, i) => {
            if (i > 0 && crossesGap(items[i - 1].time, s.time)) {
              lossPts.push(null)
              rttPts.push(null)
            }
            const x = xAt(s.time)
            lossPts.push({ x, y: yLoss(s.loss_rate) })
            if (s.avg_rtt > 0) rttPts.push({ x, y: yRtt(s.avg_rtt) })
            else rttPts.push(null)
          })
          return {
            proxy,
            color: colorByProxy.get(proxy) ?? proxyColorAt(idx),
            items,
            lossPath: buildSegmentedPath(lossPts),
            rttPath: buildSegmentedPath(rttPts),
          }
        })
      : []

    // Direct baseline points (shared across single & multi mode)
    const directPts: Array<{ x: number; y: number } | null> = []
    const directDots: Array<{ cx: number; cy: number; clamped: boolean; rate: number }> = []
    let prevDirectTime: number | null = null
    for (const c of clusters) {
      if (c.directLoss === undefined) continue
      if (prevDirectTime !== null && crossesGap(prevDirectTime, c.time)) {
        directPts.push(null)
      }
      prevDirectTime = c.time
      const clamped = scaleMode === 'proxy-first' && c.directLoss > maxLoss
      const cx = xAt(c.time)
      const cy = clamped ? LOSS_PAD_T : yLoss(c.directLoss)
      directPts.push({ x: cx, y: cy })
      if (clamped || clusters.length <= 42 || c.directLoss > alertThreshold) {
        directDots.push({ cx, cy, clamped, rate: c.directLoss })
      }
    }

    // Single-node RTT segments (split on gaps)
    const singleRttSegments: MonitorSample[][] = []
    if (!multiMode) {
      let cur: MonitorSample[] = []
      sorted.forEach((s, i) => {
        if (i > 0 && crossesGap(sorted[i - 1].time, s.time) && cur.length) {
          singleRttSegments.push(cur)
          cur = []
        }
        cur.push(s)
      })
      if (cur.length) singleRttSegments.push(cur)
    }

    const ticks = buildTimeTicks(minT, maxT, drawW, spanHours)

    return {
      sorted,
      clusters,
      minT,
      maxT,
      spanMs,
      spanHours,
      hasShortSpan,
      drawW,
      gaps,
      hasDirect,
      hasDirectRtt,
      directMax,
      maxLoss,
      hasClamped,
      rttMin,
      rttMax,
      lossDrawH,
      rttDrawH,
      barW,
      slots,
      slotCount,
      peakLabels,
      nodeSeries,
      directPath: buildSegmentedPath(directPts),
      directDots,
      singleRttSegments,
      ticks,
      xAt,
      yLoss,
      yRtt,
    }
  }, [samples, chartWidth, multiMode, alertThreshold, scaleMode, hiddenSeries, distinctProxies, colorByProxy])

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!chartData || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    if (px < PAD_L - 8 || px > chartWidth - PAD_R + 8) {
      setHoverInfo(null)
      return
    }
    const clampedPx = Math.max(PAD_L, Math.min(chartWidth - PAD_R, px))
    const targetTime = chartData.minT + ((clampedPx - PAD_L) / chartData.drawW) * chartData.spanMs
    const hitGap = chartData.gaps.find((g) => targetTime > g.start && targetTime < g.end)
    if (hitGap) {
      setHoverInfo({ px: clampedPx, py, stageW: rect.width, stageH: rect.height, gap: hitGap })
      return
    }
    if (multiMode) {
      let best = chartData.clusters[0]
      let bestDist = Infinity
      for (const c of chartData.clusters) {
        const d = Math.abs(c.time - targetTime)
        if (d < bestDist) {
          bestDist = d
          best = c
        }
      }
      setHoverInfo({
        px: chartData.xAt(best.time),
        py,
        stageW: rect.width,
        stageH: rect.height,
        cluster: best,
      })
    } else {
      let best = chartData.sorted[0]
      let bestDist = Infinity
      for (const s of chartData.sorted) {
        const d = Math.abs(s.time - targetTime)
        if (d < bestDist) {
          bestDist = d
          best = s
        }
      }
      setHoverInfo({
        px: chartData.xAt(best.time),
        py,
        stageW: rect.width,
        stageH: rect.height,
        sample: best,
      })
    }
  }

  const diagnose = (lossRate: number, hasDirect: boolean, directLossRate: number) => {
    const pHigh = lossRate > alertThreshold
    const dHigh = hasDirect && directLossRate > alertThreshold
    if (pHigh && dHigh) return { text: msg.speedtest.monDiagBoth, color: theme.palette.warning.main }
    if (pHigh && !dHigh) return { text: msg.speedtest.monDiagProxyOnly, color: theme.palette.error.main }
    if (!pHigh && dHigh) return { text: msg.speedtest.monDiagDirectOnly, color: DIRECT_LOSS_COLOR }
    if (lossRate > 0 && (!hasDirect || directLossRate === 0)) {
      return { text: msg.speedtest.monDiagMild, color: theme.palette.warning.main }
    }
    return { text: msg.speedtest.monDiagHealthy, color: theme.palette.success.main }
  }

  if (!chartData) return null

  const activeSlotIdx =
    hoverInfo && !hoverInfo.gap
      ? Math.min(
          chartData.slotCount - 1,
          Math.max(
            0,
            Math.floor(
              (((hoverInfo.sample?.time ?? hoverInfo.cluster?.time ?? chartData.minT) - chartData.minT) /
                chartData.spanMs) *
                chartData.slotCount,
            ),
          ),
        )
      : -1

  const thresholdY = alertThreshold <= chartData.maxLoss ? chartData.yLoss(alertThreshold) : null

  return (
    <Box
      sx={{
        p: 1.5,
        borderRadius: 2,
        border: 1,
        borderColor: 'divider',
        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.03 : 0.015),
      }}
    >
      {/* 顶部覆盖说明 & 量程切换（第 1 行）+ 可点击图例栏（第 2 行，防止文字被挤压折行） */}
      <Stack
        spacing={0.85}
        sx={{
          pb: 1,
          mb: 1,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Stack
          direction="row"
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
            <Typography
              variant="caption"
              sx={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
            >
              {msg.speedtest.monCoverageFmt
                .replace('{n}', String(chartData.sorted.length))
                .replace('{start}', fmtShortTime(chartData.minT, chartData.spanHours))
                .replace('{end}', fmtShortTime(chartData.maxT, chartData.spanHours))
                .replace('{dur}', fmtDuration(chartData.spanMs))}
            </Typography>
            {chartData.gaps.length > 0 && (
              <Box
                sx={{
                  px: 0.75,
                  py: 0.15,
                  borderRadius: 1,
                  border: 1,
                  borderColor: 'divider',
                  fontSize: 10.5,
                  color: 'text.secondary',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  whiteSpace: 'nowrap',
                }}
              >
                {msg.speedtest.monGapBadge}
              </Box>
            )}
          </Stack>

          {chartData.hasDirect && isVisible('directLoss') && (
            <ToggleButtonGroup
              size="small"
              exclusive
              value={scaleMode}
              onChange={(_e, val: 'proxy-first' | 'full' | null) => {
                if (val) setScaleMode(val)
              }}
              sx={{ height: 22 }}
            >
              <ToggleButton value="proxy-first" sx={{ px: 0.9, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                {msg.speedtest.monScaleProxyFirst}
              </ToggleButton>
              <ToggleButton value="full" sx={{ px: 0.9, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                {msg.speedtest.monScaleFull}
              </ToggleButton>
            </ToggleButtonGroup>
          )}
        </Stack>

        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
          {multiMode ? (
            <>
              {distinctProxies.map((proxy, idx) => {
                const color = colorByProxy.get(proxy) ?? proxyColorAt(idx)
                const on = isVisible(`node:${proxy}`)
                return (
                  <LegendPill
                    key={proxy}
                    active={on}
                    onClick={() => toggleSeries(`node:${proxy}`)}
                    icon={<Box sx={{ width: 10, height: 3, borderRadius: 1, bgcolor: color }} />}
                    label={proxy}
                  />
                )
              })}
              {chartData.hasDirect && (
                <LegendPill
                  active={isVisible('directLoss')}
                  onClick={() => toggleSeries('directLoss')}
                  icon={
                    <Box
                      sx={{
                        width: 10,
                        height: 0,
                        borderTop: `2px dashed ${DIRECT_LOSS_COLOR}`,
                      }}
                    />
                  }
                  label={msg.speedtest.monLegendDirect}
                />
              )}
            </>
          ) : (
            <>
              <LegendPill
                active={isVisible('proxyLoss')}
                onClick={() => toggleSeries('proxyLoss')}
                icon={
                  <Stack direction="row" spacing="2px" sx={{ alignItems: 'flex-end', height: 10 }}>
                    <Box sx={{ width: 3, height: 4, bgcolor: 'success.main', borderRadius: 0.5 }} />
                    <Box sx={{ width: 3, height: 7, bgcolor: 'warning.main', borderRadius: 0.5 }} />
                    <Box sx={{ width: 3, height: 10, bgcolor: 'error.main', borderRadius: 0.5 }} />
                  </Stack>
                }
                label={msg.speedtest.monLegendLoss}
              />
              {chartData.hasDirect && (
                <LegendPill
                  active={isVisible('directLoss')}
                  onClick={() => toggleSeries('directLoss')}
                  icon={
                    <svg width="14" height="10" viewBox="0 0 14 10">
                      <line x1="0" y1="5" x2="14" y2="5" stroke={DIRECT_LOSS_COLOR} strokeWidth="1.8" strokeDasharray="3 2" />
                      <circle cx="7" cy="5" r="2.4" fill={theme.palette.background.paper} stroke={DIRECT_LOSS_COLOR} strokeWidth="1.5" />
                    </svg>
                  }
                  label={msg.speedtest.monLegendDirect}
                />
              )}
              <LegendPill
                active={isVisible('avgRtt')}
                onClick={() => toggleSeries('avgRtt')}
                icon={<Box sx={{ width: 12, height: 2.2, borderRadius: 1, bgcolor: 'primary.main' }} />}
                label={msg.speedtest.monLegendRtt}
              />
              <LegendPill
                active={isVisible('p95Rtt')}
                onClick={() => toggleSeries('p95Rtt')}
                icon={
                  <Box
                    sx={{
                      width: 12,
                      height: 8,
                      borderRadius: 0.5,
                      bgcolor: alpha(theme.palette.primary.main, 0.2),
                      borderTop: `1.5px dashed ${theme.palette.primary.main}`,
                    }}
                  />
                }
                label={msg.speedtest.monLegendP95}
              />
              {chartData.hasDirectRtt && (
                <LegendPill
                  active={isVisible('directRtt')}
                  onClick={() => toggleSeries('directRtt')}
                  icon={<Box sx={{ width: 12, height: 0, borderTop: `2px dashed ${DIRECT_RTT_COLOR}` }} />}
                  label={msg.speedtest.monLegendDirectRtt}
                />
              )}
            </>
          )}
        </Stack>
      </Stack>

      {/* 联动双轨图表交互区 */}
      <Box
        ref={stageRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverInfo(null)}
        sx={{ position: 'relative', userSelect: 'none', touchAction: 'none', minWidth: 0 }}
      >
        {/* 顶部状态条 */}
        <Box sx={{ mb: 1 }}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.4 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
              {msg.speedtest.monStripTitle}
            </Typography>
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
              <MiniDot color={theme.palette.success.main} label={msg.speedtest.monStripOk} />
              <MiniDot color={theme.palette.warning.main} label={msg.speedtest.monStripWarn} />
              <MiniDot color={theme.palette.error.main} label={msg.speedtest.monStripAlert} />
              <MiniDot color={alpha(theme.palette.text.secondary, 0.35)} label={msg.speedtest.monStripEmpty} />
            </Stack>
          </Stack>
          <Box sx={{ width: '100%', height: 14 }}>
            <svg width={chartWidth} height={14} viewBox={`0 0 ${chartWidth} 14`} style={{ display: 'block' }}>
              {chartData.slots.map((slot) => {
                let fill = alpha(theme.palette.text.secondary, 0.22)
                if (slot.worst === 0) fill = alpha(theme.palette.success.main, 0.82)
                else if (slot.worst > 0 && slot.worst <= alertThreshold) fill = theme.palette.warning.main
                else if (slot.worst > alertThreshold) fill = theme.palette.error.main
                const isActive = slot.i === activeSlotIdx
                return (
                  <rect
                    key={slot.i}
                    x={slot.x}
                    y={isActive ? 0.5 : 2}
                    width={slot.w}
                    height={isActive ? 13 : 10}
                    rx={2}
                    fill={fill}
                  />
                )
              })}
              {hoverInfo && (
                <line
                  x1={hoverInfo.px}
                  y1={0}
                  x2={hoverInfo.px}
                  y2={14}
                  stroke={theme.palette.text.primary}
                  strokeOpacity={0.55}
                  strokeWidth={1.2}
                  strokeDasharray="2 2"
                />
              )}
            </svg>
          </Box>
        </Box>

        {/* 上轨：丢包率对比 */}
        <Box sx={{ mb: 0.75 }}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.25 }}>
            <Typography variant="caption" sx={{ fontWeight: 600, fontSize: 11.5 }}>
              {msg.speedtest.monTrackLossTitle}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
              {chartData.hasClamped
                ? msg.speedtest.monClampedHintFmt
                    .replace('{max}', String(chartData.maxLoss))
                    .replace('{d}', chartData.directMax.toFixed(0))
                : msg.speedtest.monRangeLabelFmt
                    .replace('{max}', String(chartData.maxLoss))
                    .replace('{th}', String(alertThreshold))}
            </Typography>
          </Stack>
          <Box ref={lossWrapRef} sx={{ width: '100%', height: LOSS_H }}>
            <svg width={chartWidth} height={LOSS_H} viewBox={`0 0 ${chartWidth} ${LOSS_H}`} style={{ display: 'block', overflow: 'visible' }}>
              <defs>
                <pattern id={gapPatternLoss} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                  <line x1="0" y1="0" x2="0" y2="8" stroke={theme.palette.text.secondary} strokeOpacity={0.18} strokeWidth={2.5} />
                </pattern>
              </defs>

              {/* 断档斜线区域 */}
              {chartData.gaps.map((g, idx) => (
                <rect
                  key={`lg-${idx}`}
                  x={chartData.xAt(g.start)}
                  y={LOSS_PAD_T}
                  width={Math.max(4, chartData.xAt(g.end) - chartData.xAt(g.start))}
                  height={chartData.lossDrawH}
                  fill={`url(#${gapPatternLoss})`}
                  stroke={theme.palette.divider}
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
              ))}

              {/* Y 轴网格与刻度 */}
              {[0, 0.5, 1].map((frac) => {
                const y = LOSS_PAD_T + chartData.lossDrawH * (1 - frac)
                return (
                  <g key={frac}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={chartWidth - PAD_R}
                      y2={y}
                      stroke={theme.palette.divider}
                      strokeDasharray={frac === 0 ? undefined : '3 3'}
                      strokeWidth={1}
                    />
                    <text x={PAD_L - 7} y={y + 4} textAnchor="end" fontSize={11} fill={theme.palette.text.secondary}>
                      {Math.round(chartData.maxLoss * frac)}%
                    </text>
                  </g>
                )
              })}

              {/* 单节点丢包柱 */}
              {!multiMode &&
                isVisible('proxyLoss') &&
                chartData.sorted.map((s, i) => {
                  const cx = chartData.xAt(s.time)
                  const h =
                    s.loss_rate > 0
                      ? Math.max(5, (Math.min(s.loss_rate, chartData.maxLoss) / chartData.maxLoss) * chartData.lossDrawH)
                      : 4
                  const y = LOSS_PAD_T + chartData.lossDrawH - h
                  const fill =
                    s.loss_rate === 0
                      ? alpha(theme.palette.success.main, 0.52)
                      : s.loss_rate <= alertThreshold
                        ? theme.palette.warning.main
                        : theme.palette.error.main
                  const isActive = hoverInfo?.sample?.id
                    ? hoverInfo.sample.id === s.id
                    : hoverInfo?.sample?.time === s.time
                  const opacity = hoverInfo?.sample ? (isActive ? 1 : 0.42) : 0.92
                  return (
                    <rect
                      key={s.id || `${s.time}-${i}`}
                      x={cx - chartData.barW / 2}
                      y={y}
                      width={chartData.barW}
                      height={h}
                      rx={2}
                      fill={fill}
                      opacity={opacity}
                    />
                  )
                })}

              {/* 多节点丢包折线 */}
              {multiMode &&
                chartData.nodeSeries.map((ns) => {
                  if (hiddenSeries[`node:${ns.proxy}`]) return null
                  return (
                    <g key={`nl-${ns.proxy}`}>
                      {ns.lossPath && (
                        <path
                          d={ns.lossPath}
                          fill="none"
                          stroke={ns.color}
                          strokeWidth={1.9}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {ns.items.length <= 42 &&
                        ns.items.map((s, idx) => (
                          <circle
                            key={s.id || `${ns.proxy}-${idx}`}
                            cx={chartData.xAt(s.time)}
                            cy={chartData.yLoss(s.loss_rate)}
                            r={s.loss_rate > alertThreshold ? 3.5 : 2.3}
                            fill={s.loss_rate > alertThreshold ? theme.palette.error.main : ns.color}
                            stroke={theme.palette.background.paper}
                            strokeWidth={1}
                          />
                        ))}
                    </g>
                  )
                })}

              {/* 告警阈值虚线 */}
              {thresholdY !== null && (() => {
                const bottomY = LOSS_PAD_T + chartData.lossDrawH
                const badgeAbove = thresholdY >= LOSS_PAD_T + 20 || bottomY - thresholdY < 20
                const rectY = badgeAbove ? Math.max(LOSS_PAD_T - 2, thresholdY - 19) : thresholdY + 4
                return (
                  <g>
                    <line
                      x1={PAD_L}
                      y1={thresholdY}
                      x2={chartWidth - PAD_R}
                      y2={thresholdY}
                      stroke={theme.palette.error.main}
                      strokeOpacity={0.75}
                      strokeDasharray="5 3"
                      strokeWidth={1.25}
                    />
                    <rect
                      x={chartWidth - PAD_R - 66}
                      y={rectY}
                      width={64}
                      height={16}
                      rx={4}
                      fill={theme.palette.background.paper}
                      fillOpacity={0.94}
                      stroke={alpha(theme.palette.error.main, 0.35)}
                      strokeWidth={0.8}
                    />
                    <text
                      x={chartWidth - PAD_R - 34}
                      y={rectY + 11.5}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={600}
                      fill={theme.palette.error.main}
                    >
                      {msg.speedtest.monThresholdFmt.replace('{n}', String(alertThreshold))}
                    </text>
                  </g>
                )
              })()}

              {/* 国内直连丢包虚线与顶边超界徽标 */}
              {chartData.hasDirect && isVisible('directLoss') && (
                <g>
                  {chartData.directPath && (
                    <path
                      d={chartData.directPath}
                      fill="none"
                      stroke={DIRECT_LOSS_COLOR}
                      strokeWidth={1.75}
                      strokeDasharray="4 3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {chartData.directDots.map((d, idx) =>
                    d.clamped ? (
                      <g key={`dc-${idx}`}>
                        <polygon
                          points={`${d.cx},${LOSS_PAD_T - 1} ${d.cx - 4.5},${LOSS_PAD_T + 7} ${d.cx + 4.5},${LOSS_PAD_T + 7}`}
                          fill={DIRECT_LOSS_COLOR}
                        />
                        <rect
                          x={Math.min(chartWidth - PAD_R - 44, Math.max(PAD_L + 2, d.cx - 22))}
                          y={LOSS_PAD_T - 18}
                          width={44}
                          height={16}
                          rx={4}
                          fill={DIRECT_LOSS_COLOR}
                        />
                        <text
                          x={Math.min(chartWidth - PAD_R - 22, Math.max(PAD_L + 24, d.cx))}
                          y={LOSS_PAD_T - 6}
                          textAnchor="middle"
                          fontSize={10.5}
                          fontWeight={600}
                          fill="#fff"
                        >
                          ↑{Math.round(d.rate)}%
                        </text>
                      </g>
                    ) : (
                      <circle
                        key={`dd-${idx}`}
                        cx={d.cx}
                        cy={d.cy}
                        r={3}
                        fill={theme.palette.background.paper}
                        stroke={DIRECT_LOSS_COLOR}
                        strokeWidth={1.6}
                      />
                    ),
                  )}
                </g>
              )}

              {/* 单节点超阈值峰值标签 */}
              {chartData.peakLabels.map((p, idx) => (
                <text
                  key={`pk-${idx}`}
                  x={p.cx}
                  y={p.y}
                  textAnchor={p.anchor}
                  fontSize={11}
                  fontWeight={700}
                  fill={theme.palette.error.main}
                >
                  {p.rate.toFixed(1)}%
                </text>
              ))}

              {/* 十字准线与高亮点 */}
              {hoverInfo && (
                <line
                  x1={hoverInfo.px}
                  y1={LOSS_PAD_T}
                  x2={hoverInfo.px}
                  y2={LOSS_PAD_T + chartData.lossDrawH}
                  stroke={theme.palette.text.primary}
                  strokeOpacity={0.55}
                  strokeWidth={1.2}
                  strokeDasharray="3 2"
                />
              )}
              {hoverInfo?.sample && isVisible('directLoss') && hoverInfo.sample.has_direct && (
                <circle
                  cx={hoverInfo.px}
                  cy={
                    scaleMode === 'proxy-first' && (hoverInfo.sample.direct_loss_rate ?? 0) > chartData.maxLoss
                      ? LOSS_PAD_T
                      : chartData.yLoss(hoverInfo.sample.direct_loss_rate ?? 0)
                  }
                  r={4.8}
                  fill={DIRECT_LOSS_COLOR}
                  stroke={theme.palette.background.paper}
                  strokeWidth={1.8}
                />
              )}
            </svg>
          </Box>
        </Box>

        {/* 下轨：延迟与抖动趋势 */}
        <Box>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.25 }}>
            <Typography variant="caption" sx={{ fontWeight: 600, fontSize: 11.5 }}>
              {msg.speedtest.monTrackRttTitle}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
              {msg.speedtest.monRttSpanFmt
                .replace('{min}', String(chartData.rttMin))
                .replace('{max}', String(chartData.rttMax))}
            </Typography>
          </Stack>
          <Box sx={{ width: '100%', height: RTT_H }}>
            <svg width={chartWidth} height={RTT_H} viewBox={`0 0 ${chartWidth} ${RTT_H}`} style={{ display: 'block', overflow: 'visible' }}>
              <defs>
                <pattern id={gapPatternRtt} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                  <line x1="0" y1="0" x2="0" y2="8" stroke={theme.palette.text.secondary} strokeOpacity={0.18} strokeWidth={2.5} />
                </pattern>
              </defs>

              {chartData.gaps.map((g, idx) => (
                <rect
                  key={`rg-${idx}`}
                  x={chartData.xAt(g.start)}
                  y={RTT_PAD_T}
                  width={Math.max(4, chartData.xAt(g.end) - chartData.xAt(g.start))}
                  height={chartData.rttDrawH}
                  fill={`url(#${gapPatternRtt})`}
                  stroke={theme.palette.divider}
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
              ))}

              {[0, 0.5, 1].map((frac) => {
                const y = RTT_PAD_T + chartData.rttDrawH * (1 - frac)
                const val = Math.round(chartData.rttMin + (chartData.rttMax - chartData.rttMin) * frac)
                return (
                  <g key={frac}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={chartWidth - PAD_R}
                      y2={y}
                      stroke={theme.palette.divider}
                      strokeDasharray={frac === 0 ? undefined : '3 3'}
                      strokeWidth={1}
                    />
                    <text x={PAD_L - 7} y={y + 4} textAnchor="end" fontSize={11} fill={theme.palette.text.secondary}>
                      {val}
                    </text>
                  </g>
                )
              })}

              {/* 单节点：P95 包络带 + 平均延迟线 + 直连延迟线 */}
              {!multiMode &&
                chartData.singleRttSegments.map((seg, idx) => {
                  const topPts = seg.map((s) => `${chartData.xAt(s.time).toFixed(1)},${chartData.yRtt(s.p95_rtt || s.avg_rtt).toFixed(1)}`)
                  const botPts = seg
                    .slice()
                    .reverse()
                    .map((s) => {
                      const baseVal = isVisible('avgRtt') ? s.avg_rtt : chartData.rttMin
                      return `${chartData.xAt(s.time).toFixed(1)},${chartData.yRtt(baseVal).toFixed(1)}`
                    })
                  const avgPts = seg.map((s) => `${chartData.xAt(s.time).toFixed(1)},${chartData.yRtt(s.avg_rtt).toFixed(1)}`).join(' ')
                  const dSeg = seg.filter((s) => s.has_direct && (s.direct_avg_rtt ?? 0) > 0)
                  const dPts = dSeg.map((s) => `${chartData.xAt(s.time).toFixed(1)},${chartData.yRtt(s.direct_avg_rtt ?? 0).toFixed(1)}`).join(' ')
                  return (
                    <g key={`seg-${idx}`}>
                      {isVisible('p95Rtt') && seg.length >= 2 && (
                        <>
                          <polygon points={topPts.concat(botPts).join(' ')} fill={theme.palette.primary.main} fillOpacity={0.14} />
                          <polyline
                            points={topPts.join(' ')}
                            fill="none"
                            stroke={theme.palette.primary.main}
                            strokeOpacity={0.52}
                            strokeWidth={1.15}
                            strokeDasharray="3 2"
                          />
                        </>
                      )}
                      {isVisible('directRtt') && dSeg.length >= 2 && (
                        <polyline
                          points={dPts}
                          fill="none"
                          stroke={DIRECT_RTT_COLOR}
                          strokeWidth={1.55}
                          strokeDasharray="4 3"
                          strokeLinecap="round"
                        />
                      )}
                      {isVisible('avgRtt') &&
                        (seg.length === 1 ? (
                          <circle cx={chartData.xAt(seg[0].time)} cy={chartData.yRtt(seg[0].avg_rtt)} r={3} fill={theme.palette.primary.main} />
                        ) : (
                          <polyline
                            points={avgPts}
                            fill="none"
                            stroke={theme.palette.primary.main}
                            strokeWidth={2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ))}
                    </g>
                  )
                })}

              {/* 多节点：各节点平均延迟对比 */}
              {multiMode &&
                chartData.nodeSeries.map((ns) => {
                  if (hiddenSeries[`node:${ns.proxy}`] || !ns.rttPath) return null
                  return (
                    <path
                      key={`nr-${ns.proxy}`}
                      d={ns.rttPath}
                      fill="none"
                      stroke={ns.color}
                      strokeWidth={1.85}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )
                })}

              {/* 真实时间 X 轴刻度 */}
              {chartData.ticks.map((t, idx) => (
                <text
                  key={`${t.text}-${idx}`}
                  x={t.x}
                  y={RTT_H - 6}
                  textAnchor={t.anchor}
                  fontSize={11}
                  fill={theme.palette.text.secondary}
                >
                  {t.text}
                </text>
              ))}

              {/* 下轨十字准线与高亮点 */}
              {hoverInfo && (
                <line
                  x1={hoverInfo.px}
                  y1={RTT_PAD_T}
                  x2={hoverInfo.px}
                  y2={RTT_PAD_T + chartData.rttDrawH}
                  stroke={theme.palette.text.primary}
                  strokeOpacity={0.55}
                  strokeWidth={1.2}
                  strokeDasharray="3 2"
                />
              )}
              {hoverInfo?.sample && isVisible('avgRtt') && hoverInfo.sample.avg_rtt > 0 && (
                <circle
                  cx={hoverInfo.px}
                  cy={chartData.yRtt(hoverInfo.sample.avg_rtt)}
                  r={4.5}
                  fill={theme.palette.primary.main}
                  stroke={theme.palette.background.paper}
                  strokeWidth={1.8}
                />
              )}
              {hoverInfo?.sample && isVisible('p95Rtt') && hoverInfo.sample.p95_rtt > 0 && (
                <circle
                  cx={hoverInfo.px}
                  cy={chartData.yRtt(hoverInfo.sample.p95_rtt)}
                  r={3.5}
                  fill={theme.palette.background.paper}
                  stroke={theme.palette.primary.main}
                  strokeWidth={1.6}
                />
              )}
              {hoverInfo?.cluster &&
                hoverInfo.cluster.items.map((item) => {
                  if (hiddenSeries[`node:${item.proxy}`] || item.avg_rtt <= 0) return null
                  return (
                    <circle
                      key={`hc-${item.proxy}`}
                      cx={hoverInfo.px}
                      cy={chartData.yRtt(item.avg_rtt)}
                      r={4}
                      fill={colorByProxy.get(item.proxy) ?? theme.palette.primary.main}
                      stroke={theme.palette.background.paper}
                      strokeWidth={1.6}
                    />
                  )
                })}
            </svg>
          </Box>
        </Box>

        {/* 浮层 Tooltip */}
        {hoverInfo?.gap && (
          <Box
            sx={{
              position: 'absolute',
              pointerEvents: 'none',
              zIndex: 20,
              px: 1.25,
              py: 0.75,
              borderRadius: 1.5,
              border: 1,
              borderColor: 'divider',
              bgcolor: 'background.paper',
              boxShadow: 4,
              whiteSpace: 'nowrap',
              left: Math.max(
                4,
                hoverInfo.px + 200 > hoverInfo.stageW ? hoverInfo.px - 208 : hoverInfo.px + 12,
              ),
              top: Math.max(16, Math.min(hoverInfo.stageH - 44, hoverInfo.py - 14)),
            }}
          >
            <Typography variant="caption" color="text.secondary">
              {msg.speedtest.monGapTooltipFmt.replace('{dur}', fmtDuration(hoverInfo.gap.end - hoverInfo.gap.start))}
            </Typography>
          </Box>
        )}

        {hoverInfo?.sample && (() => {
          const s = hoverInfo.sample
          const diag = diagnose(s.loss_rate, Boolean(s.has_direct), s.direct_loss_rate ?? 0)
          const lossColor =
            s.loss_rate === 0
              ? theme.palette.success.main
              : s.loss_rate <= alertThreshold
                ? theme.palette.warning.main
                : theme.palette.error.main
          const tipW = 264
          const estH = 216
          const left = hoverInfo.px + 14 + tipW > hoverInfo.stageW ? hoverInfo.px - tipW - 14 : hoverInfo.px + 14
          const top = Math.max(8, Math.min(hoverInfo.stageH - estH, hoverInfo.py - estH / 2))
          const dLabel = shortTargetLabel(s.direct_target)
          const pLabel = shortTargetLabel(s.target)
          return (
            <Box
              sx={{
                position: 'absolute',
                pointerEvents: 'none',
                zIndex: 20,
                width: tipW,
                maxWidth: 'calc(100% - 12px)',
                p: 1.25,
                borderRadius: 2,
                border: 1,
                borderColor: 'divider',
                bgcolor: 'background.paper',
                boxShadow: 6,
                left: Math.max(4, left),
                top,
              }}
            >
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', pb: 0.6, borderBottom: 1, borderColor: 'divider' }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {fmtDateTime(s.time, chartData.hasShortSpan)}
                  </Typography>
                  <Stack direction="row" spacing={0.5}>
                    <Box sx={{ px: 0.6, py: 0.1, borderRadius: 0.75, border: 1, borderColor: 'divider', fontSize: 10, color: 'text.secondary', textTransform: 'uppercase' }}>
                      {s.probe_mode}
                    </Box>
                    {s.burst_verified && (
                      <Box sx={{ px: 0.6, py: 0.1, borderRadius: 0.75, fontSize: 10, fontWeight: 600, bgcolor: alpha(theme.palette.error.main, 0.14), color: 'error.main' }}>
                        {msg.speedtest.monBurstTag}
                      </Box>
                    )}
                  </Stack>
                </Stack>

                <Stack direction="row" sx={{ justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant="caption" color="text.secondary" noWrap>
                    {s.proxy}
                    {pLabel ? ` → ${pLabel}` : ''}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                    {s.device || '-'}
                  </Typography>
                </Stack>

                <Stack spacing={0.35} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="caption" color="text.secondary">
                      {msg.speedtest.monTooltipProxyLoss}
                    </Typography>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: lossColor }}>
                      {s.loss_rate.toFixed(1)}%{' '}
                      <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>
                        ({s.received}/{s.sent}
                        {s.out_of_order > 0 ? ` · ${msg.speedtest.monTooltipOooFmt.replace('{n}', String(s.out_of_order))}` : ''})
                      </Box>
                    </Typography>
                  </Stack>
                  {s.has_direct && (
                    <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="caption" color="text.secondary">
                        {msg.speedtest.monTooltipDirectLoss}
                        {dLabel ? ` (${dLabel})` : ''}
                      </Typography>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: DIRECT_LOSS_COLOR }}>
                        {(s.direct_loss_rate ?? 0).toFixed(1)}%
                      </Typography>
                    </Stack>
                  )}
                </Stack>

                <Box
                  sx={{
                    pt: 0.6,
                    borderTop: 1,
                    borderColor: 'divider',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    columnGap: 1.5,
                    rowGap: 0.25,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <Kv label={msg.speedtest.monTooltipAvg} value={`${Math.round(s.avg_rtt)} ms`} bold />
                  <Kv label={msg.speedtest.monTooltipP95} value={`${Math.round(s.p95_rtt)} ms`} bold />
                  <Kv label={msg.speedtest.monTooltipJitter} value={`${Math.round(s.jitter)} ms`} />
                  {s.has_direct && (s.direct_avg_rtt ?? 0) > 0 && (
                    <Kv label={msg.speedtest.monTooltipDirect} value={`${Math.round(s.direct_avg_rtt ?? 0)} ms`} />
                  )}
                </Box>

                <Box
                  sx={{
                    px: 0.9,
                    py: 0.5,
                    borderRadius: 1.25,
                    bgcolor: alpha(diag.color, 0.12),
                    color: diag.color,
                    fontSize: 11,
                    fontWeight: 600,
                    lineHeight: 1.35,
                  }}
                >
                  {diag.text}
                </Box>
              </Stack>
            </Box>
          )
        })()}

        {hoverInfo?.cluster && (() => {
          const c = hoverInfo.cluster
          const sortedItems = c.items.slice().sort((a, b) => b.loss_rate - a.loss_rate || b.avg_rtt - a.avg_rtt)
          const shownItems = sortedItems.slice(0, 8)
          const tipW = 268
          const estH = 72 + shownItems.length * 22 + (c.directLoss !== undefined ? 28 : 0)
          const left = hoverInfo.px + 14 + tipW > hoverInfo.stageW ? hoverInfo.px - tipW - 14 : hoverInfo.px + 14
          const top = Math.max(8, Math.min(hoverInfo.stageH - estH, hoverInfo.py - estH / 2))
          const dLabel = shortTargetLabel(c.directTarget)
          return (
            <Box
              sx={{
                position: 'absolute',
                pointerEvents: 'none',
                zIndex: 20,
                width: tipW,
                maxWidth: 'calc(100% - 12px)',
                p: 1.25,
                borderRadius: 2,
                border: 1,
                borderColor: 'divider',
                bgcolor: 'background.paper',
                boxShadow: 6,
                left: Math.max(4, left),
                top,
              }}
            >
              <Stack spacing={0.65}>
                <Typography variant="caption" sx={{ fontWeight: 700, pb: 0.5, borderBottom: 1, borderColor: 'divider', fontVariantNumeric: 'tabular-nums' }}>
                  {fmtDateTime(c.time, chartData.hasShortSpan)}
                </Typography>
                <Stack spacing={0.35} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {shownItems.map((item) => {
                    const dotColor = colorByProxy.get(item.proxy) ?? theme.palette.primary.main
                    const lColor =
                      item.loss_rate === 0
                        ? theme.palette.success.main
                        : item.loss_rate <= alertThreshold
                          ? theme.palette.warning.main
                          : theme.palette.error.main
                    return (
                      <Stack key={item.id || item.proxy} direction="row" spacing={0.75} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', minWidth: 0 }}>
                          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: dotColor, flexShrink: 0 }} />
                          <Typography variant="caption" noWrap>
                            {item.proxy}
                          </Typography>
                        </Stack>
                        <Typography variant="caption" sx={{ flexShrink: 0 }}>
                          <Box component="span" sx={{ fontWeight: 700, color: lColor }}>
                            {item.loss_rate.toFixed(1)}%
                          </Box>
                          <Box component="span" color="text.secondary">
                            {' · '}
                            {Math.round(item.avg_rtt)}ms
                          </Box>
                        </Typography>
                      </Stack>
                    )
                  })}
                </Stack>
                {c.directLoss !== undefined && (
                  <Stack
                    direction="row"
                    sx={{
                      pt: 0.5,
                      borderTop: 1,
                      borderColor: 'divider',
                      justifyContent: 'space-between',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {msg.speedtest.monTooltipDirectLoss}
                      {dLabel ? ` (${dLabel})` : ''}
                    </Typography>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: DIRECT_LOSS_COLOR }}>
                      {c.directLoss.toFixed(1)}%
                      {c.directRtt ? ` · ${Math.round(c.directRtt)}ms` : ''}
                    </Typography>
                  </Stack>
                )}
              </Stack>
            </Box>
          )
        })()}
      </Box>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, pt: 0.75, borderTop: 1, borderColor: 'divider', fontSize: 11 }}>
        {msg.speedtest.monTooltipHint}
      </Typography>
    </Box>
  )
}

const LegendPill = ({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  icon: ReactNode
  label: string
}) => (
  <Box
    component="button"
    type="button"
    onClick={onClick}
    sx={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 0.6,
      px: 0.85,
      py: 0.25,
      borderRadius: 99,
      border: 1,
      borderColor: 'divider',
      bgcolor: active ? 'action.hover' : 'transparent',
      color: 'text.primary',
      fontSize: 11,
      cursor: 'pointer',
      opacity: active ? 1 : 0.42,
      textDecoration: active ? 'none' : 'line-through',
      transition: 'opacity 0.14s ease',
      maxWidth: 150,
      '&:hover': { borderColor: 'primary.main' },
    }}
  >
    <Box sx={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>{icon}</Box>
    <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {label}
    </Box>
  </Box>
)

const MiniDot = ({ color, label }: { color: string; label: string }) => (
  <Stack direction="row" spacing={0.4} sx={{ alignItems: 'center' }}>
    <Box sx={{ width: 7, height: 7, borderRadius: 0.5, bgcolor: color }} />
    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
      {label}
    </Typography>
  </Stack>
)

const Kv = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => (
  <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
    <Typography variant="caption" color="text.secondary">
      {label}
    </Typography>
    <Typography variant="caption" sx={{ fontWeight: bold ? 700 : 500 }}>
      {value}
    </Typography>
  </Stack>
)
