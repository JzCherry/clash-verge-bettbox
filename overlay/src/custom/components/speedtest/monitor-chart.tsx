import {
  AddRounded,
  MouseOutlined,
  RemoveRounded,
  RestartAltRounded,
  ShowChartOutlined,
} from '@mui/icons-material'
import { Box, IconButton, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { MonitorSample } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

import {
  type ChartBarBucket,
  type DirectBarBucket,
  type GapInterval,
  type HeightMode,
  bucketizeDirect,
  bucketizeSeries,
  buildSegmentedPath,
  buildTimeTicks,
  clampZoomWindow,
  detectGaps,
  extractDirectBaseline,
  fmtDateTime,
  fmtDuration,
  fmtShortTime,
  getLossVisualState,
  lossHeightRatio,
  lossPaletteLegend,
  niceCeilLoss,
  proxyColorAt,
  shortTargetLabel,
  zoomWindowAtAnchor,
} from './monitor-chart-utils'
import { MonitorMinimap } from './monitor-minimap'

const DIRECT_LOSS_COLOR = '#9333ea'
const DIRECT_RTT_COLOR = '#06b6d4'

interface MonitorChartProps {
  samples: MonitorSample[]
  nodeOrder: string[]
  multiMode: boolean
  alertThreshold: number
  hours: number
  onSelectProxy?: (proxy: string) => void
  onZoomChange?: (range: [number, number] | null) => void
}

const PAD_L = 44
const PAD_R = 16
const SINGLE_LOSS_H = 176
const SINGLE_LOSS_PAD_T = 22
const SINGLE_LOSS_PAD_B = 10
const LANE_PAD_T = 8
const LANE_PAD_B = 6
const DIRECT_LANE_H = 42
const RTT_H = 128
const RTT_PAD_T = 12
const RTT_PAD_B = 26

interface HoverPayload {
  px: number
  py: number
  stageW: number
  stageH: number
  time: number
  gap?: GapInterval
  singleBucket?: ChartBarBucket
  multiCluster?: {
    time: number
    startTime: number
    endTime: number
    isMerged: boolean
    rows: Array<{
      proxy: string
      color: string
      bucket: ChartBarBucket
    }>
    direct?: DirectBarBucket
  }
}

export const MonitorChart = ({
  samples,
  nodeOrder,
  multiMode,
  alertThreshold,
  onSelectProxy,
  onZoomChange,
}: MonitorChartProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()
  const chartId = useId().replace(/:/g, '')
  const gapPatternId = `mon-gap-${chartId}`

  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [chartWidth, setChartWidth] = useState(640)
  const [heightMode, setHeightMode] = useState<HeightMode>('smart')
  const [scaleMode, setScaleMode] = useState<'proxy-first' | 'full'>('proxy-first')
  const [hiddenSeries, setHiddenSeries] = useState<Record<string, boolean>>({})
  const [showRttTrack, setShowRttTrack] = useState(true)
  const [wheelZoomEnabled, setWheelZoomEnabled] = useState(false)
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [hoverInfo, setHoverInfo] = useState<HoverPayload | null>(null)
  const [brushBox, setBrushBox] = useState<{ x1: number; x2: number; t1: number; t2: number } | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const dragRef = useRef<{
    mode: 'none' | 'brush' | 'pan'
    startX: number
    startViewStart: number
    startViewEnd: number
    moved: boolean
  }>({
    mode: 'none',
    startX: 0,
    startViewStart: 0,
    startViewEnd: 0,
    moved: false,
  })

  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width)
      if (w > 200) setChartWidth(w)
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [samples.length])

  const applyZoom = useCallback(
    (next: [number, number] | null) => {
      setZoomRange(next)
      onZoomChange?.(next)
    },
    [onZoomChange],
  )

  const isVisible = useCallback((key: string) => !hiddenSeries[key], [hiddenSeries])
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

  const sortedSamples = useMemo(
    () => samples.slice().sort((a, b) => a.time - b.time),
    [samples],
  )

  const directBaselineAll = useMemo(
    () => extractDirectBaseline(sortedSamples),
    [sortedSamples],
  )

  const fullBounds = useMemo(() => {
    if (!sortedSamples.length) return { minT: 0, maxT: 60_000, spanMs: 60_000 }
    const minT = sortedSamples[0].time
    const lastT = sortedSamples[sortedSamples.length - 1].time
    const maxT = lastT <= minT ? minT + 60_000 : lastT
    return { minT, maxT, spanMs: Math.max(60_000, maxT - minT) }
  }, [sortedSamples])

  const minSpanMs = useMemo(
    () => Math.min(fullBounds.spanMs, Math.max(60_000, fullBounds.spanMs * 0.015)),
    [fullBounds.spanMs],
  )

  // 当数据跨度缩小时自动裁剪过期选区，保持视窗合法
  const effectiveZoom = useMemo<[number, number] | null>(() => {
    if (!zoomRange) return null
    return clampZoomWindow(zoomRange[0], zoomRange[1], fullBounds.minT, fullBounds.maxT, minSpanMs)
  }, [zoomRange, fullBounds.minT, fullBounds.maxT, minSpanMs])

  const viewStart = effectiveZoom ? effectiveZoom[0] : fullBounds.minT
  const viewEnd = effectiveZoom ? effectiveZoom[1] : fullBounds.maxT
  const isZoomed = effectiveZoom !== null
  const viewSpanMs = Math.max(1, viewEnd - viewStart)
  const viewSpanHours = viewSpanMs / 3_600_000
  const drawW = Math.max(40, chartWidth - PAD_L - PAD_R)
  const maxBars = Math.max(18, Math.floor(drawW / 7.5))

  const xAt = useCallback(
    (t: number) => PAD_L + ((t - viewStart) / viewSpanMs) * drawW,
    [viewStart, viewSpanMs, drawW],
  )
  const timeAt = useCallback(
    (x: number) => {
      const clamped = Math.max(PAD_L, Math.min(PAD_L + drawW, x))
      return viewStart + ((clamped - PAD_L) / drawW) * viewSpanMs
    },
    [viewStart, viewSpanMs, drawW],
  )

  const chartModel = useMemo(() => {
    if (!sortedSamples.length) return null
    const inViewAll = sortedSamples.filter((s) => s.time >= viewStart && s.time <= viewEnd)
    const allTimes = sortedSamples.map((s) => s.time)
    const gapsAll = detectGaps(allTimes)
    const viewGaps = gapsAll
      .map((g) => ({ start: Math.max(g.start, viewStart), end: Math.min(g.end, viewEnd) }))
      .filter((g) => g.end > g.start)
    const crossesGap = (t1: number, t2: number) => gapsAll.some((g) => t1 <= g.start && t2 >= g.end)

    const hasDirect = directBaselineAll.length > 0
    const hasDirectRtt = directBaselineAll.some((d) => d.avgRtt > 0)
    const directVisible = isVisible('directLoss') && hasDirect
    const hasShortSpan = viewSpanHours < 1.2 && inViewAll.length >= 2

    // 分桶：单节点 / 多节点泳道
    const singleBuckets = multiMode
      ? []
      : bucketizeSeries(sortedSamples, viewStart, viewEnd, maxBars)

    const visibleProxies = multiMode
      ? distinctProxies.filter((p) => isVisible(`node:${p}`))
      : distinctProxies

    const lanes = multiMode
      ? visibleProxies.map((proxy, idx) => {
          const items = sortedSamples.filter((s) => s.proxy === proxy)
          const buckets = bucketizeSeries(items, viewStart, viewEnd, maxBars)
          const viewItems = items.filter((s) => s.time >= viewStart && s.time <= viewEnd)
          let sumLoss = 0
          let peakLoss = 0
          let rttSum = 0
          let rttCnt = 0
          for (const s of viewItems) {
            sumLoss += s.loss_rate
            if (s.loss_rate > peakLoss) peakLoss = s.loss_rate
            if (s.avg_rtt > 0) {
              rttSum += s.avg_rtt
              rttCnt++
            }
          }
          const latestMode = viewItems[viewItems.length - 1]?.probe_mode ?? items[items.length - 1]?.probe_mode ?? ''
          return {
            proxy,
            color: colorByProxy.get(proxy) ?? proxyColorAt(idx),
            latestMode,
            buckets,
            count: viewItems.length,
            avgLoss: viewItems.length > 0 ? sumLoss / viewItems.length : 0,
            peakLoss,
            avgRtt: rttCnt > 0 ? rttSum / rttCnt : 0,
          }
        })
      : []

    const directBuckets = hasDirect
      ? bucketizeDirect(directBaselineAll, viewStart, viewEnd, maxBars)
      : []
    const directInView = directBaselineAll.filter((d) => d.time >= viewStart && d.time <= viewEnd)
    const directAvgLoss =
      directInView.length > 0
        ? directInView.reduce((acc, d) => acc + d.lossRate, 0) / directInView.length
        : 0
    const directPeakLoss = directInView.reduce((acc, d) => Math.max(acc, d.lossRate), 0)
    const directValidRtts = directInView.filter((d) => d.avgRtt > 0)
    const directAvgRtt =
      directValidRtts.length > 0
        ? directValidRtts.reduce((acc, d) => acc + d.avgRtt, 0) / directValidRtts.length
        : 0

    // 计算统一丢包率 Y 轴量程
    let proxyMax = 0
    for (const s of inViewAll) {
      if (multiMode && !isVisible(`node:${s.proxy}`)) continue
      if (s.loss_rate > proxyMax) proxyMax = s.loss_rate
    }
    const baseProxyCeil = niceCeilLoss(Math.max(proxyMax * 1.18, alertThreshold * 2.5, 10))
    const hasClamped = !multiMode && scaleMode === 'proxy-first' && directVisible && directPeakLoss > baseProxyCeil
    const maxLoss =
      !multiMode && scaleMode === 'full' && directVisible
        ? niceCeilLoss(Math.max(proxyMax, directPeakLoss, alertThreshold * 2, 10))
        : baseProxyCeil
    const laneMaxLoss = multiMode
      ? niceCeilLoss(Math.max(proxyMax, directVisible ? directPeakLoss : 0, alertThreshold * 2.5, 10))
      : maxLoss

    // 是否发生聚合分桶
    const isMerged = multiMode
      ? lanes.some((l) => l.buckets.some((b) => b.count > 1))
      : singleBuckets.some((b) => b.count > 1)
    const mergedMaxFactor = multiMode
      ? Math.max(1, ...lanes.flatMap((l) => l.buckets.map((b) => b.count)))
      : Math.max(1, ...singleBuckets.map((b) => b.count))

    // 计算自适应 RTT 范围（排除 <=0 的断连点）
    let minR = Infinity
    let maxR = -Infinity
    const zeroRttTimes: Array<{ time: number; color: string; proxy: string }> = []

    if (multiMode) {
      for (const lane of lanes) {
        for (const b of lane.buckets) {
          if (b.avgRtt > 0) {
            minR = Math.min(minR, b.avgRtt)
            maxR = Math.max(maxR, b.avgRtt)
          } else if (b.peakLoss >= 100) {
            zeroRttTimes.push({ time: b.centerTime, color: lane.color, proxy: lane.proxy })
          }
        }
      }
      if (directVisible && isVisible('directRtt')) {
        for (const d of directBuckets) {
          if (d.avgRtt > 0) {
            minR = Math.min(minR, d.avgRtt)
            maxR = Math.max(maxR, d.avgRtt)
          }
        }
      }
    } else {
      for (const b of singleBuckets) {
        if (isVisible('avgRtt') && b.avgRtt > 0) {
          minR = Math.min(minR, b.avgRtt)
          maxR = Math.max(maxR, b.avgRtt)
        }
        if (isVisible('p95Rtt') && b.p95Rtt > 0) {
          minR = Math.min(minR, b.p95Rtt)
          maxR = Math.max(maxR, b.p95Rtt)
        }
        if (b.avgRtt <= 0 && b.peakLoss >= 100) {
          zeroRttTimes.push({
            time: b.centerTime,
            color: theme.palette.error.main,
            proxy: b.representative.proxy,
          })
        }
      }
      if (isVisible('directRtt')) {
        for (const d of directBuckets) {
          if (d.avgRtt > 0) {
            minR = Math.min(minR, d.avgRtt)
            maxR = Math.max(maxR, d.avgRtt)
          }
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

    // 计算舒适柱宽（单节点）
    const calcBarWidth = (centers: number[]) => {
      if (centers.length <= 1) return 18
      let minGap = drawW
      for (let i = 1; i < centers.length; i++) {
        const g = centers[i] - centers[i - 1]
        if (g > 0.5 && g < minGap) minGap = g
      }
      return Math.max(2.5, Math.min(22, minGap * 0.72))
    }

    const singleBarW = calcBarWidth(singleBuckets.map((b) => xAt(b.centerTime)))
    const laneBarW = calcBarWidth(
      (lanes[0]?.buckets ?? []).map((b) => xAt(b.centerTime)),
    )
    const directLaneBarW = calcBarWidth(directBuckets.map((b) => xAt(b.centerTime)))

    // 单节点峰值标注（防碰撞）
    const singleLossDrawH = SINGLE_LOSS_H - SINGLE_LOSS_PAD_T - SINGLE_LOSS_PAD_B
    const yLossSingle = (ratio: number) =>
      SINGLE_LOSS_PAD_T + singleLossDrawH - Math.min(1, Math.max(0, ratio)) * singleLossDrawH
    const singlePeakLabels: Array<{
      cx: number
      y: number
      rate: number
      anchor: 'start' | 'middle' | 'end'
    }> = []
    if (!multiMode && isVisible('proxyLoss')) {
      const cands = singleBuckets
        .filter((b) => b.peakLoss > alertThreshold)
        .map((b) => {
          const cx = xAt(b.centerTime)
          const r = lossHeightRatio(b.peakLoss, maxLoss, heightMode)
          return { cx, y: yLossSingle(r), rate: b.peakLoss }
        })
        .sort((a, b) => b.rate - a.rate)
      const chosen: typeof cands = []
      for (const c of cands) {
        if (chosen.every((k) => Math.abs(k.cx - c.cx) >= 50)) {
          chosen.push(c)
        }
      }
      for (const p of chosen) {
        const anchor: 'start' | 'middle' | 'end' =
          p.cx < PAD_L + 28 ? 'start' : p.cx > chartWidth - PAD_R - 28 ? 'end' : 'middle'
        singlePeakLabels.push({ cx: p.cx, y: Math.max(SINGLE_LOSS_PAD_T - 5, p.y - 5), rate: p.rate, anchor })
      }
    }

    // 单节点直连虚线
    const directLinePts: Array<{ x: number; y: number } | null> = []
    const directLineDots: Array<{ cx: number; cy: number; clamped: boolean; rate: number }> = []
    if (!multiMode && directVisible) {
      let prevT: number | null = null
      for (const d of directBuckets) {
        if (prevT !== null && crossesGap(prevT, d.centerTime)) directLinePts.push(null)
        prevT = d.centerTime
        const clamped = scaleMode === 'proxy-first' && d.peakLoss > maxLoss
        const cx = xAt(d.centerTime)
        const ratio = clamped ? 1 : lossHeightRatio(d.peakLoss, maxLoss, heightMode)
        const cy = clamped ? SINGLE_LOSS_PAD_T : yLossSingle(ratio)
        directLinePts.push({ x: cx, y: cy })
        if (clamped || directBuckets.length <= 42 || d.peakLoss > alertThreshold) {
          directLineDots.push({ cx, cy, clamped, rate: d.peakLoss })
        }
      }
    }

    // 延迟路径（严格在 avgRtt <= 0 或断档处断开）
    const multiRttPaths = multiMode
      ? lanes.map((lane) => {
          const pts: Array<{ x: number; y: number } | null> = []
          let prevT: number | null = null
          for (const b of lane.buckets) {
            if (prevT !== null && crossesGap(prevT, b.centerTime)) pts.push(null)
            prevT = b.centerTime
            if (b.avgRtt > 0) {
              pts.push({ x: xAt(b.centerTime), y: yRtt(b.avgRtt) })
            } else {
              pts.push(null)
            }
          }
          return { proxy: lane.proxy, color: lane.color, path: buildSegmentedPath(pts), buckets: lane.buckets }
        })
      : []

    const singleRttPaths = !multiMode
      ? (() => {
          const avgPts: Array<{ x: number; y: number } | null> = []
          const p95Polygons: string[] = []
          const p95Lines: Array<{ x: number; y: number } | null> = []
          let curTop: string[] = []
          let curBot: string[] = []
          let prevT: number | null = null
          const flushPoly = () => {
            if (curTop.length >= 2) {
              p95Polygons.push(curTop.concat(curBot.slice().reverse()).join(' '))
            }
            curTop = []
            curBot = []
          }
          for (const b of singleBuckets) {
            const broken = (prevT !== null && crossesGap(prevT, b.centerTime)) || b.avgRtt <= 0
            if (broken) {
              avgPts.push(null)
              p95Lines.push(null)
              flushPoly()
            }
            prevT = b.centerTime
            if (b.avgRtt > 0) {
              const x = xAt(b.centerTime)
              const ya = yRtt(b.avgRtt)
              const yp = yRtt(b.p95Rtt > 0 ? b.p95Rtt : b.avgRtt)
              avgPts.push({ x, y: ya })
              p95Lines.push({ x, y: yp })
              curTop.push(`${x.toFixed(1)},${yp.toFixed(1)}`)
              curBot.push(`${x.toFixed(1)},${(isVisible('avgRtt') ? ya : yRtt(rttMin)).toFixed(1)}`)
            }
          }
          flushPoly()
          return {
            avgPath: buildSegmentedPath(avgPts),
            p95LinePath: buildSegmentedPath(p95Lines),
            p95Polygons,
          }
        })()
      : null

    const directRttPts: Array<{ x: number; y: number } | null> = []
    if (isVisible('directRtt') && hasDirectRtt) {
      let prevT: number | null = null
      for (const d of directBuckets) {
        if (prevT !== null && crossesGap(prevT, d.centerTime)) directRttPts.push(null)
        prevT = d.centerTime
        if (d.avgRtt > 0) directRttPts.push({ x: xAt(d.centerTime), y: yRtt(d.avgRtt) })
        else directRttPts.push(null)
      }
    }

    const ticks = buildTimeTicks(viewStart, viewEnd, PAD_L, drawW, viewSpanHours)

    return {
      inViewAll,
      viewGaps,
      hasDirect,
      hasDirectRtt,
      directVisible,
      hasShortSpan,
      singleBuckets,
      lanes,
      directBuckets,
      directAvgLoss,
      directPeakLoss,
      directAvgRtt,
      maxLoss,
      laneMaxLoss,
      hasClamped,
      isMerged,
      mergedMaxFactor,
      rttMin,
      rttMax,
      rttDrawH,
      yRtt,
      singleBarW,
      laneBarW,
      directLaneBarW,
      singleLossDrawH,
      yLossSingle,
      singlePeakLabels,
      directLinePath: buildSegmentedPath(directLinePts),
      directLineDots,
      multiRttPaths,
      singleRttPaths,
      directRttPath: buildSegmentedPath(directRttPts),
      zeroRttTimes,
      ticks,
    }
  }, [
    sortedSamples,
    directBaselineAll,
    viewStart,
    viewEnd,
    viewSpanHours,
    maxBars,
    multiMode,
    distinctProxies,
    colorByProxy,
    isVisible,
    scaleMode,
    alertThreshold,
    heightMode,
    drawW,
    chartWidth,
    xAt,
    theme.palette.error.main,
  ])

  // 非 passive wheel 监听器，支持 Ctrl/Meta+滚轮 或 滚轮模式开关 平滑缩放
  useEffect(() => {
    const el = stageRef.current
    if (!el || !sortedSamples.length) return
    const onWheel = (e: WheelEvent) => {
      const shouldZoom = wheelZoomEnabled || e.ctrlKey || e.metaKey
      if (!shouldZoom) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const px = e.clientX - rect.left
      const ratio = Math.max(0, Math.min(1, (px - PAD_L) / Math.max(1, rect.width - PAD_L - PAD_R)))
      const factor = e.deltaY < 0 ? 1 / 1.35 : 1.35
      const next = zoomWindowAtAnchor(
        viewStart,
        viewEnd,
        fullBounds.minT,
        fullBounds.maxT,
        ratio,
        factor,
        minSpanMs,
      )
      applyZoom(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [
    sortedSamples.length,
    wheelZoomEnabled,
    viewStart,
    viewEnd,
    fullBounds.minT,
    fullBounds.maxT,
    minSpanMs,
    applyZoom,
  ])

  const buildHoverAt = useCallback(
    (px: number, py: number, stageW: number, stageH: number): HoverPayload | null => {
      if (!chartModel) return null
      if (px < PAD_L - 8 || px > chartWidth - PAD_R + 8) return null
      const clampedPx = Math.max(PAD_L, Math.min(chartWidth - PAD_R, px))
      const targetTime = timeAt(clampedPx)
      const hitGap = chartModel.viewGaps.find((g) => targetTime > g.start && targetTime < g.end)
      if (hitGap) {
        return { px: clampedPx, py, stageW, stageH, time: targetTime, gap: hitGap }
      }

      if (multiMode) {
        let bestTime = targetTime
        let bestDist = Infinity
        for (const lane of chartModel.lanes) {
          for (const b of lane.buckets) {
            const d = Math.abs(b.centerTime - targetTime)
            if (d < bestDist) {
              bestDist = d
              bestTime = b.centerTime
            }
          }
        }
        const rows: Array<{ proxy: string; color: string; bucket: ChartBarBucket }> = []
        let startTime = bestTime
        let endTime = bestTime
        let isMerged = false
        const snapTol = Math.max(2500, viewSpanMs / maxBars * 0.75)
        for (const lane of chartModel.lanes) {
          let nearest: ChartBarBucket | null = null
          let nd = Infinity
          for (const b of lane.buckets) {
            const d = Math.abs(b.centerTime - bestTime)
            if (d < nd) {
              nd = d
              nearest = b
            }
          }
          if (nearest && nd <= snapTol) {
            rows.push({ proxy: lane.proxy, color: lane.color, bucket: nearest })
            startTime = Math.min(startTime, nearest.startTime)
            endTime = Math.max(endTime, nearest.endTime)
            if (nearest.count > 1) isMerged = true
          }
        }
        if (!rows.length) return null
        let direct: DirectBarBucket | undefined
        if (chartModel.directVisible) {
          let bestD: DirectBarBucket | undefined
          let nd = Infinity
          for (const db of chartModel.directBuckets) {
            const d = Math.abs(db.centerTime - bestTime)
            if (d < nd) {
              nd = d
              bestD = db
            }
          }
          if (bestD && nd <= snapTol) direct = bestD
        }
        return {
          px: xAt(bestTime),
          py,
          stageW,
          stageH,
          time: bestTime,
          multiCluster: { time: bestTime, startTime, endTime, isMerged, rows, direct },
        }
      }

      if (!chartModel.singleBuckets.length) return null
      let best = chartModel.singleBuckets[0]
      let bestDist = Infinity
      for (const b of chartModel.singleBuckets) {
        const d = Math.abs(b.centerTime - targetTime)
        if (d < bestDist) {
          bestDist = d
          best = b
        }
      }
      return {
        px: xAt(best.centerTime),
        py,
        stageW,
        stageH,
        time: best.centerTime,
        singleBucket: best,
      }
    },
    [chartModel, chartWidth, timeAt, multiMode, viewSpanMs, maxBars, xAt],
  )

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const px = e.clientX - rect.left
    if (px < PAD_L || px > chartWidth - PAD_R) return
    const mode = e.shiftKey && isZoomed ? 'pan' : 'brush'
    dragRef.current = {
      mode,
      startX: px,
      startViewStart: viewStart,
      startViewEnd: viewEnd,
      moved: false,
    }
    if (mode === 'pan') setIsPanning(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const drag = dragRef.current

    if (drag.mode === 'brush') {
      const clampedX = Math.max(PAD_L, Math.min(chartWidth - PAD_R, px))
      if (Math.abs(clampedX - drag.startX) > 6) {
        drag.moved = true
        const x1 = Math.min(drag.startX, clampedX)
        const x2 = Math.max(drag.startX, clampedX)
        setBrushBox({ x1, x2, t1: timeAt(x1), t2: timeAt(x2) })
        setHoverInfo(null)
      }
      return
    }

    if (drag.mode === 'pan') {
      const dx = px - drag.startX
      if (Math.abs(dx) > 2) drag.moved = true
      const dt = -(dx / drawW) * (drag.startViewEnd - drag.startViewStart)
      const next = clampZoomWindow(
        drag.startViewStart + dt,
        drag.startViewEnd + dt,
        fullBounds.minT,
        fullBounds.maxT,
        minSpanMs,
      )
      applyZoom(next)
      setHoverInfo(null)
      return
    }

    setHoverInfo(buildHoverAt(px, py, rect.width, rect.height))
  }

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (drag.mode === 'none') return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (drag.mode === 'brush' && drag.moved && brushBox) {
      applyZoom(clampZoomWindow(brushBox.t1, brushBox.t2, fullBounds.minT, fullBounds.maxT, minSpanMs))
    }
    dragRef.current.mode = 'none'
    setBrushBox(null)
    setIsPanning(false)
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

  const handleZoomButton = (factor: number) => {
    applyZoom(
      zoomWindowAtAnchor(viewStart, viewEnd, fullBounds.minT, fullBounds.maxT, 0.5, factor, minSpanMs),
    )
  }

  if (!chartModel) return null

  const palette = lossPaletteLegend(isDark)
  const laneH = chartModel.lanes.length > 6 ? 44 : 56
  const laneDrawH = laneH - LANE_PAD_T - LANE_PAD_B
  const directLaneDrawH = DIRECT_LANE_H - 6 - 5
  const showRtt = !multiMode || showRttTrack

  const renderThresholdLine = (top: number, drawH: number, maxVal: number, showBadge: boolean) => {
    if (alertThreshold > maxVal) return null
    const ratio = lossHeightRatio(alertThreshold, maxVal, heightMode)
    const y = top + drawH - ratio * drawH
    const bottomY = top + drawH
    const badgeAbove = y >= top + 20 || bottomY - y < 20
    const rectY = badgeAbove ? Math.max(top - 2, y - 18) : y + 4
    return (
      <g>
        <line
          x1={PAD_L}
          y1={y}
          x2={chartWidth - PAD_R}
          y2={y}
          stroke={theme.palette.error.main}
          strokeOpacity={showBadge ? 0.72 : 0.45}
          strokeDasharray="4 3"
          strokeWidth={showBadge ? 1.2 : 1}
        />
        {showBadge && (
          <>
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
          </>
        )}
      </g>
    )
  }

  return (
    <Box
      ref={rootRef}
      sx={{
        p: 1.5,
        borderRadius: 2,
        border: 1,
        borderColor: 'divider',
        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.03 : 0.015),
      }}
    >
      {/* 顶部工具栏（第 1 行：视窗状态与缩放/高度控制；第 2 行：状态色阶与系列显隐） */}
      <Stack spacing={0.9} sx={{ pb: 1, mb: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 0.6 }}
        >
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
            {isZoomed ? (
              <Box
                sx={{
                  px: 0.85,
                  py: 0.2,
                  borderRadius: 1,
                  bgcolor: alpha(theme.palette.primary.main, isDark ? 0.2 : 0.1),
                  color: 'primary.main',
                  fontSize: 11,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {msg.speedtest.monZoomSelectionFmt
                  .replace('{start}', fmtShortTime(viewStart, viewSpanHours, viewSpanHours < 0.75))
                  .replace('{end}', fmtShortTime(viewEnd, viewSpanHours, viewSpanHours < 0.75))
                  .replace('{dur}', fmtDuration(viewSpanMs))}
              </Box>
            ) : (
              <Typography
                variant="caption"
                sx={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
              >
                {msg.speedtest.monCoverageFmt
                  .replace('{n}', String(chartModel.inViewAll.length))
                  .replace('{start}', fmtShortTime(viewStart, viewSpanHours))
                  .replace('{end}', fmtShortTime(viewEnd, viewSpanHours))
                  .replace('{dur}', fmtDuration(viewSpanMs))}
              </Typography>
            )}

            {chartModel.isMerged && (
              <Box
                sx={{
                  px: 0.7,
                  py: 0.15,
                  borderRadius: 1,
                  bgcolor: alpha(theme.palette.info.main, isDark ? 0.18 : 0.1),
                  color: 'info.main',
                  fontSize: 10.5,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {msg.speedtest.monBucketMergedFmt.replace('{n}', String(chartModel.mergedMaxFactor))}
              </Box>
            )}

            {chartModel.viewGaps.length > 0 && (
              <Box
                sx={{
                  px: 0.7,
                  py: 0.15,
                  borderRadius: 1,
                  border: 1,
                  borderColor: 'divider',
                  fontSize: 10.5,
                  color: 'text.secondary',
                  whiteSpace: 'nowrap',
                }}
              >
                {msg.speedtest.monGapBadge}
              </Box>
            )}
          </Stack>

          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={heightMode}
              onChange={(_e, val: HeightMode | null) => {
                if (val) setHeightMode(val)
              }}
              sx={{ height: 22 }}
            >
              <ToggleButton value="smart" sx={{ px: 0.85, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                {msg.speedtest.monHeightSmart}
              </ToggleButton>
              <ToggleButton value="linear" sx={{ px: 0.85, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                {msg.speedtest.monHeightLinear}
              </ToggleButton>
            </ToggleButtonGroup>

            {!multiMode && chartModel.hasDirect && isVisible('directLoss') && (
              <ToggleButtonGroup
                size="small"
                exclusive
                value={scaleMode}
                onChange={(_e, val: 'proxy-first' | 'full' | null) => {
                  if (val) setScaleMode(val)
                }}
                sx={{ height: 22 }}
              >
                <ToggleButton value="proxy-first" sx={{ px: 0.85, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                  {msg.speedtest.monScaleProxyFirst}
                </ToggleButton>
                <ToggleButton value="full" sx={{ px: 0.85, py: 0, fontSize: 10.5, lineHeight: 1 }}>
                  {msg.speedtest.monScaleFull}
                </ToggleButton>
              </ToggleButtonGroup>
            )}

            <Stack
              direction="row"
              spacing={0.1}
              sx={{
                alignItems: 'center',
                px: 0.35,
                borderRadius: 1,
                border: 1,
                borderColor: 'divider',
                bgcolor: 'background.paper',
                height: 22,
              }}
            >
              <Tooltip title={msg.speedtest.monZoomIn} arrow>
                <span>
                  <IconButton
                    size="small"
                    disabled={viewSpanMs <= minSpanMs * 1.02}
                    onClick={() => handleZoomButton(0.55)}
                    sx={{ p: 0.2 }}
                  >
                    <AddRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={msg.speedtest.monZoomOut} arrow>
                <span>
                  <IconButton
                    size="small"
                    disabled={!isZoomed}
                    onClick={() => handleZoomButton(1.8)}
                    sx={{ p: 0.2 }}
                  >
                    <RemoveRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={msg.speedtest.monZoomReset} arrow>
                <span>
                  <IconButton
                    size="small"
                    disabled={!isZoomed}
                    onClick={() => applyZoom(null)}
                    sx={{ p: 0.2 }}
                  >
                    <RestartAltRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={msg.speedtest.monWheelZoomTip} arrow>
                <IconButton
                  size="small"
                  color={wheelZoomEnabled ? 'primary' : 'default'}
                  onClick={() => setWheelZoomEnabled((v) => !v)}
                  sx={{
                    p: 0.2,
                    bgcolor: wheelZoomEnabled ? alpha(theme.palette.primary.main, 0.14) : 'transparent',
                  }}
                >
                  <MouseOutlined sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            </Stack>
          </Stack>
        </Stack>

        {/* 第 2 行：5 档状态色阶 + 可点击显隐图例 */}
        <Stack
          direction="row"
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 0.6 }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.4 }}>
            <StateSwatch color={palette.ok} label={msg.speedtest.monStateOk} />
            <StateSwatch color={palette.mild} label={msg.speedtest.monStateMild.replace('{th}', String(alertThreshold))} />
            <StateSwatch color={palette.warn} label={msg.speedtest.monStateWarn} />
            <StateSwatch color={palette.severe} label={msg.speedtest.monStateSevere} />
            <StateSwatch color={palette.down} capColor={palette.downCap} label={msg.speedtest.monStateDown} />
          </Stack>

          <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.4 }}>
            {multiMode ? (
              <>
                {distinctProxies.map((proxy, idx) => {
                  const color = colorByProxy.get(proxy) ?? proxyColorAt(idx)
                  return (
                    <LegendPill
                      key={proxy}
                      active={isVisible(`node:${proxy}`)}
                      onClick={() => toggleSeries(`node:${proxy}`)}
                      icon={<Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />}
                      label={proxy}
                    />
                  )
                })}
                {chartModel.hasDirect && (
                  <LegendPill
                    active={isVisible('directLoss')}
                    onClick={() => toggleSeries('directLoss')}
                    icon={<Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DIRECT_LOSS_COLOR }} />}
                    label={msg.speedtest.monLegendDirect}
                  />
                )}
                <LegendPill
                  active={showRttTrack}
                  onClick={() => setShowRttTrack((v) => !v)}
                  icon={<ShowChartOutlined sx={{ fontSize: 13 }} />}
                  label={showRttTrack ? msg.speedtest.monRttToggleHide : msg.speedtest.monRttToggleShow}
                />
              </>
            ) : (
              <>
                <LegendPill
                  active={isVisible('proxyLoss')}
                  onClick={() => toggleSeries('proxyLoss')}
                  icon={
                    <Stack direction="row" spacing="2px" sx={{ alignItems: 'flex-end', height: 10 }}>
                      <Box sx={{ width: 3, height: 4, bgcolor: palette.ok, borderRadius: 0.5 }} />
                      <Box sx={{ width: 3, height: 7, bgcolor: palette.warn, borderRadius: 0.5 }} />
                      <Box sx={{ width: 3, height: 10, bgcolor: palette.down, borderRadius: 0.5 }} />
                    </Stack>
                  }
                  label={msg.speedtest.monLegendLoss}
                />
                {chartModel.hasDirect && (
                  <LegendPill
                    active={isVisible('directLoss')}
                    onClick={() => toggleSeries('directLoss')}
                    icon={
                      <svg width="14" height="10" viewBox="0 0 14 10">
                        <line x1="0" y1="5" x2="14" y2="5" stroke={DIRECT_LOSS_COLOR} strokeWidth="1.8" strokeDasharray="3 2" />
                        <circle cx="7" cy="5" r="2.3" fill={theme.palette.background.paper} stroke={DIRECT_LOSS_COLOR} strokeWidth="1.5" />
                      </svg>
                    }
                    label={msg.speedtest.monLegendDirect}
                  />
                )}
                <LegendPill
                  active={isVisible('avgRtt')}
                  onClick={() => toggleSeries('avgRtt')}
                  icon={<Box sx={{ width: 11, height: 2.2, borderRadius: 1, bgcolor: 'primary.main' }} />}
                  label={msg.speedtest.monLegendRtt}
                />
                <LegendPill
                  active={isVisible('p95Rtt')}
                  onClick={() => toggleSeries('p95Rtt')}
                  icon={
                    <Box
                      sx={{
                        width: 11,
                        height: 8,
                        borderRadius: 0.5,
                        bgcolor: alpha(theme.palette.primary.main, 0.2),
                        borderTop: `1.5px dashed ${theme.palette.primary.main}`,
                      }}
                    />
                  }
                  label={msg.speedtest.monLegendP95}
                />
                {chartModel.hasDirectRtt && (
                  <LegendPill
                    active={isVisible('directRtt')}
                    onClick={() => toggleSeries('directRtt')}
                    icon={<Box sx={{ width: 11, height: 0, borderTop: `2px dashed ${DIRECT_RTT_COLOR}` }} />}
                    label={msg.speedtest.monLegendDirectRtt}
                  />
                )}
              </>
            )}
          </Stack>
        </Stack>
      </Stack>

      {/* 全景缩略状态导航条（Focus + Context Brush） */}
      <MonitorMinimap
        samples={sortedSamples}
        hiddenProxies={hiddenSeries}
        multiMode={multiMode}
        alertThreshold={alertThreshold}
        fullMinT={fullBounds.minT}
        fullMaxT={fullBounds.maxT}
        viewStart={viewStart}
        viewEnd={viewEnd}
        isZoomed={isZoomed}
        minSpanMs={minSpanMs}
        chartWidth={chartWidth}
        padL={PAD_L}
        padR={PAD_R}
        hoverTime={hoverInfo?.time ?? null}
        onZoomChange={applyZoom}
      />

      {/* 主图表统一手势交互区 */}
      <Box
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        onPointerLeave={() => {
          if (dragRef.current.mode === 'none') setHoverInfo(null)
        }}
        onDoubleClick={() => applyZoom(null)}
        sx={{
          position: 'relative',
          userSelect: 'none',
          touchAction: 'pan-y',
          cursor: isPanning ? 'grabbing' : 'crosshair',
          minWidth: 0,
        }}
      >
        {/* 多节点：Grafana Status History 风格彩色柱状泳道 */}
        {multiMode ? (
          <Stack spacing={0.75} sx={{ mb: showRtt ? 1 : 0.25 }}>
            {chartModel.lanes.map((lane) => (
              <Box
                key={lane.proxy}
                sx={{
                  borderRadius: 1.25,
                  border: 1,
                  borderColor: 'divider',
                  bgcolor: alpha(theme.palette.background.paper, isDark ? 0.35 : 0.72),
                  pt: 0.45,
                  pb: 0.2,
                }}
              >
                {/* 泳道 Header */}
                <Stack
                  direction="row"
                  sx={{
                    px: 1,
                    pb: 0.2,
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 1,
                  }}
                >
                  <Stack direction="row" spacing={0.65} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: lane.color, flexShrink: 0 }} />
                    <Tooltip title={onSelectProxy ? msg.speedtest.monDrilldownTip : ''} arrow enterDelay={350}>
                      <Typography
                        variant="caption"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => onSelectProxy?.(lane.proxy)}
                        noWrap
                        sx={{
                          fontWeight: 700,
                          fontSize: 11.5,
                          cursor: onSelectProxy ? 'pointer' : 'default',
                          '&:hover': onSelectProxy ? { color: 'primary.main', textDecoration: 'underline' } : undefined,
                        }}
                      >
                        {lane.proxy}
                      </Typography>
                    </Tooltip>
                    {lane.latestMode && (
                      <Box
                        sx={{
                          px: 0.5,
                          py: 0.05,
                          borderRadius: 0.6,
                          border: 1,
                          borderColor: 'divider',
                          fontSize: 9.5,
                          color: 'text.secondary',
                          textTransform: 'uppercase',
                          lineHeight: 1.3,
                          flexShrink: 0,
                        }}
                      >
                        {lane.latestMode}
                      </Box>
                    )}
                  </Stack>

                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}
                  >
                    <Typography
                      variant="caption"
                      sx={{
                        fontSize: 11,
                        fontWeight: 700,
                        color:
                          lane.count === 0
                            ? 'text.secondary'
                            : getLossVisualState(lane.avgLoss, alertThreshold, isDark).fill,
                      }}
                    >
                      {lane.count > 0 ? `${lane.avgLoss.toFixed(1)}%` : '-'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                      {lane.count > 0 ? msg.speedtest.monPeakShortFmt.replace('{p}', lane.peakLoss.toFixed(1)) : ''}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, minWidth: 42, textAlign: 'right' }}>
                      {lane.avgRtt > 0 ? `${Math.round(lane.avgRtt)} ms` : '-'}
                    </Typography>
                  </Stack>
                </Stack>

                {/* 泳道柱状图 */}
                <svg width={chartWidth} height={laneH} viewBox={`0 0 ${chartWidth} ${laneH}`} style={{ display: 'block' }}>
                  <defs>
                    <pattern id={`${gapPatternId}-${lane.proxy.replace(/[^a-zA-Z0-9_-]/g, '')}`} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                      <line x1="0" y1="0" x2="0" y2="8" stroke={theme.palette.text.secondary} strokeOpacity={0.18} strokeWidth={2.5} />
                    </pattern>
                  </defs>

                  {chartModel.viewGaps.map((g) => (
                    <rect
                      key={`lg-${g.start}-${g.end}`}
                      x={xAt(g.start)}
                      y={LANE_PAD_T}
                      width={Math.max(3, xAt(g.end) - xAt(g.start))}
                      height={laneDrawH}
                      fill={`url(#${gapPatternId}-${lane.proxy.replace(/[^a-zA-Z0-9_-]/g, '')})`}
                    />
                  ))}

                  <line
                    x1={PAD_L}
                    y1={LANE_PAD_T + laneDrawH}
                    x2={chartWidth - PAD_R}
                    y2={LANE_PAD_T + laneDrawH}
                    stroke={theme.palette.divider}
                    strokeWidth={1}
                  />

                  <text x={PAD_L - 7} y={LANE_PAD_T + 9} textAnchor="end" fontSize={9.5} fill={theme.palette.text.secondary}>
                    {chartModel.laneMaxLoss}%
                  </text>
                  <text x={PAD_L - 7} y={LANE_PAD_T + laneDrawH} textAnchor="end" fontSize={9.5} fill={theme.palette.text.secondary}>
                    0%
                  </text>

                  {renderThresholdLine(LANE_PAD_T, laneDrawH, chartModel.laneMaxLoss, false)}

                  {lane.buckets.map((b) => {
                    const cx = xAt(b.centerTime)
                    const ratio = lossHeightRatio(b.peakLoss, chartModel.laneMaxLoss, heightMode)
                    const h = Math.max(3, ratio * laneDrawH)
                    const y = LANE_PAD_T + laneDrawH - h
                    const vis = getLossVisualState(b.peakLoss, alertThreshold, isDark)
                    const focused =
                      hoverInfo?.multiCluster &&
                      Math.abs(hoverInfo.time - b.centerTime) < Math.max(2500, (viewSpanMs / maxBars) * 0.75)
                    const dimmed = Boolean(hoverInfo?.multiCluster && !focused)
                    return (
                      <g key={b.key} opacity={dimmed ? 0.36 : 0.96}>
                        <rect
                          x={cx - chartModel.laneBarW / 2}
                          y={y}
                          width={chartModel.laneBarW}
                          height={h}
                          rx={Math.min(2.2, chartModel.laneBarW / 2)}
                          fill={vis.fill}
                        />
                        {vis.capColor && (
                          <rect
                            x={cx - chartModel.laneBarW / 2}
                            y={y}
                            width={chartModel.laneBarW}
                            height={Math.min(2.4, h)}
                            rx={1}
                            fill={vis.capColor}
                          />
                        )}
                      </g>
                    )
                  })}

                  {/* 未显示延迟轨时，在最下方泳道底部不画刻度（统一由底部轴处理） */}
                </svg>
              </Box>
            ))}

            {/* 国内直连基线泳道 */}
            {chartModel.directVisible && (
              <Box
                sx={{
                  borderRadius: 1.25,
                  border: 1,
                  borderStyle: 'dashed',
                  borderColor: alpha(DIRECT_LOSS_COLOR, 0.38),
                  bgcolor: alpha(DIRECT_LOSS_COLOR, isDark ? 0.06 : 0.03),
                  pt: 0.4,
                  pb: 0.15,
                }}
              >
                <Stack
                  direction="row"
                  sx={{ px: 1, pb: 0.15, justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <Stack direction="row" spacing={0.65} sx={{ alignItems: 'center' }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DIRECT_LOSS_COLOR }} />
                    <Typography variant="caption" sx={{ fontWeight: 700, fontSize: 11, color: DIRECT_LOSS_COLOR }}>
                      {msg.speedtest.monDirectLaneTitle}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    <Typography variant="caption" sx={{ fontSize: 10.5, fontWeight: 700, color: DIRECT_LOSS_COLOR }}>
                      {chartModel.directAvgLoss.toFixed(1)}%
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                      {msg.speedtest.monPeakShortFmt.replace('{p}', chartModel.directPeakLoss.toFixed(1))}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, minWidth: 42, textAlign: 'right' }}>
                      {chartModel.directAvgRtt > 0 ? `${Math.round(chartModel.directAvgRtt)} ms` : '-'}
                    </Typography>
                  </Stack>
                </Stack>
                <svg width={chartWidth} height={DIRECT_LANE_H} viewBox={`0 0 ${chartWidth} ${DIRECT_LANE_H}`} style={{ display: 'block' }}>
                  <line
                    x1={PAD_L}
                    y1={6 + directLaneDrawH}
                    x2={chartWidth - PAD_R}
                    y2={6 + directLaneDrawH}
                    stroke={alpha(DIRECT_LOSS_COLOR, 0.35)}
                    strokeWidth={1}
                  />
                  <text x={PAD_L - 7} y={14} textAnchor="end" fontSize={9.5} fill={theme.palette.text.secondary}>
                    {chartModel.laneMaxLoss}%
                  </text>
                  {chartModel.directBuckets.map((db) => {
                    const cx = xAt(db.centerTime)
                    const ratio = lossHeightRatio(db.peakLoss, chartModel.laneMaxLoss, heightMode)
                    const h = Math.max(3, ratio * directLaneDrawH)
                    const y = 6 + directLaneDrawH - h
                    const vis = getLossVisualState(db.peakLoss, alertThreshold, isDark)
                    return (
                      <rect
                        key={db.key}
                        x={cx - chartModel.directLaneBarW / 2}
                        y={y}
                        width={chartModel.directLaneBarW}
                        height={h}
                        rx={Math.min(2, chartModel.directLaneBarW / 2)}
                        fill={vis.fill}
                        fillOpacity={0.85}
                      />
                    )
                  })}
                </svg>
              </Box>
            )}

            {/* 多节点折叠延迟轨时补上底部统一时间刻度 */}
            {!showRtt && (
              <svg width={chartWidth} height={22} viewBox={`0 0 ${chartWidth} 22`} style={{ display: 'block' }}>
                {chartModel.ticks.map((t) => (
                  <text
                    key={`${t.text}-${t.x.toFixed(1)}`}
                    x={t.x}
                    y={14}
                    textAnchor={t.anchor}
                    fontSize={11}
                    fill={theme.palette.text.secondary}
                  >
                    {t.text}
                  </text>
                ))}
              </svg>
            )}
          </Stack>
        ) : (
          /* 单节点：高分辨率 5 档状态彩色柱状图 */
          <Box sx={{ mb: 0.75 }}>
            <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.25 }}>
              <Typography variant="caption" sx={{ fontWeight: 600, fontSize: 11.5 }}>
                {msg.speedtest.monTrackLossTitle}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                {chartModel.hasClamped
                  ? msg.speedtest.monClampedHintFmt
                      .replace('{max}', String(chartModel.maxLoss))
                      .replace('{d}', chartModel.directPeakLoss.toFixed(0))
                  : msg.speedtest.monRangeLabelFmt
                      .replace('{max}', String(chartModel.maxLoss))
                      .replace('{th}', String(alertThreshold))}
              </Typography>
            </Stack>
            <svg width={chartWidth} height={SINGLE_LOSS_H} viewBox={`0 0 ${chartWidth} ${SINGLE_LOSS_H}`} style={{ display: 'block', overflow: 'visible' }}>
              <defs>
                <pattern id={gapPatternId} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                  <line x1="0" y1="0" x2="0" y2="8" stroke={theme.palette.text.secondary} strokeOpacity={0.18} strokeWidth={2.5} />
                </pattern>
              </defs>

              {chartModel.viewGaps.map((g) => (
                <rect
                  key={`sg-${g.start}-${g.end}`}
                  x={xAt(g.start)}
                  y={SINGLE_LOSS_PAD_T}
                  width={Math.max(4, xAt(g.end) - xAt(g.start))}
                  height={chartModel.singleLossDrawH}
                  fill={`url(#${gapPatternId})`}
                  stroke={theme.palette.divider}
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
              ))}

              {[0, 0.5, 1].map((frac) => {
                const ratio = frac === 0 ? 0 : lossHeightRatio(chartModel.maxLoss * frac, chartModel.maxLoss, heightMode)
                const y = frac === 0 ? SINGLE_LOSS_PAD_T + chartModel.singleLossDrawH : chartModel.yLossSingle(ratio)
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
                      {Math.round(chartModel.maxLoss * frac)}%
                    </text>
                  </g>
                )
              })}

              {isVisible('proxyLoss') &&
                chartModel.singleBuckets.map((b) => {
                  const cx = xAt(b.centerTime)
                  const ratio = lossHeightRatio(b.peakLoss, chartModel.maxLoss, heightMode)
                  const h = Math.max(4, ratio * chartModel.singleLossDrawH)
                  const y = SINGLE_LOSS_PAD_T + chartModel.singleLossDrawH - h
                  const vis = getLossVisualState(b.peakLoss, alertThreshold, isDark)
                  const isActive = hoverInfo?.singleBucket?.key === b.key
                  const opacity = hoverInfo?.singleBucket ? (isActive ? 1 : 0.36) : 0.94
                  return (
                    <g key={b.key} opacity={opacity}>
                      <rect
                        x={cx - chartModel.singleBarW / 2}
                        y={y}
                        width={chartModel.singleBarW}
                        height={h}
                        rx={Math.min(2.5, chartModel.singleBarW / 2)}
                        fill={vis.fill}
                      />
                      {vis.capColor && (
                        <rect
                          x={cx - chartModel.singleBarW / 2}
                          y={y}
                          width={chartModel.singleBarW}
                          height={Math.min(3, h)}
                          rx={1}
                          fill={vis.capColor}
                        />
                      )}
                    </g>
                  )
                })}

              {renderThresholdLine(SINGLE_LOSS_PAD_T, chartModel.singleLossDrawH, chartModel.maxLoss, true)}

              {chartModel.directVisible && (
                <g>
                  {chartModel.directLinePath && (
                    <path
                      d={chartModel.directLinePath}
                      fill="none"
                      stroke={DIRECT_LOSS_COLOR}
                      strokeWidth={1.75}
                      strokeDasharray="4 3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {chartModel.directLineDots.map((d) =>
                    d.clamped ? (
                      <g key={`dc-${d.cx.toFixed(1)}-${d.rate.toFixed(1)}`}>
                        <polygon
                          points={`${d.cx},${SINGLE_LOSS_PAD_T - 1} ${d.cx - 4.5},${SINGLE_LOSS_PAD_T + 7} ${d.cx + 4.5},${SINGLE_LOSS_PAD_T + 7}`}
                          fill={DIRECT_LOSS_COLOR}
                        />
                        <rect
                          x={Math.min(chartWidth - PAD_R - 44, Math.max(PAD_L + 2, d.cx - 22))}
                          y={SINGLE_LOSS_PAD_T - 18}
                          width={44}
                          height={16}
                          rx={4}
                          fill={DIRECT_LOSS_COLOR}
                        />
                        <text
                          x={Math.min(chartWidth - PAD_R - 22, Math.max(PAD_L + 24, d.cx))}
                          y={SINGLE_LOSS_PAD_T - 6}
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
                        key={`dd-${d.cx.toFixed(1)}-${d.cy.toFixed(1)}`}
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

              {chartModel.singlePeakLabels.map((p) => (
                <text
                  key={`pk-${p.cx.toFixed(1)}-${p.rate.toFixed(1)}`}
                  x={p.cx}
                  y={p.y}
                  textAnchor={p.anchor}
                  fontSize={10.5}
                  fontWeight={700}
                  fill={theme.palette.error.main}
                >
                  {p.rate.toFixed(1)}%
                </text>
              ))}
            </svg>
          </Box>
        )}

        {/* 底部联动延迟趋势轨（断连点断开曲线，避免 0ms 误导） */}
        {showRtt && (
          <Box>
            <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.25 }}>
              <Typography variant="caption" sx={{ fontWeight: 600, fontSize: 11.5 }}>
                {msg.speedtest.monTrackRttTitle}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                {msg.speedtest.monRttSpanFmt
                  .replace('{min}', String(chartModel.rttMin))
                  .replace('{max}', String(chartModel.rttMax))}
              </Typography>
            </Stack>
            <svg width={chartWidth} height={RTT_H} viewBox={`0 0 ${chartWidth} ${RTT_H}`} style={{ display: 'block', overflow: 'visible' }}>
              <defs>
                <pattern id={`${gapPatternId}-rtt`} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                  <line x1="0" y1="0" x2="0" y2="8" stroke={theme.palette.text.secondary} strokeOpacity={0.18} strokeWidth={2.5} />
                </pattern>
              </defs>

              {chartModel.viewGaps.map((g) => (
                <rect
                  key={`rg-${g.start}-${g.end}`}
                  x={xAt(g.start)}
                  y={RTT_PAD_T}
                  width={Math.max(4, xAt(g.end) - xAt(g.start))}
                  height={chartModel.rttDrawH}
                  fill={`url(#${gapPatternId}-rtt)`}
                  stroke={theme.palette.divider}
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
              ))}

              {[0, 0.5, 1].map((frac) => {
                const y = RTT_PAD_T + chartModel.rttDrawH * (1 - frac)
                const val = Math.round(chartModel.rttMin + (chartModel.rttMax - chartModel.rttMin) * frac)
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

              {!multiMode && chartModel.singleRttPaths && (
                <g>
                  {isVisible('p95Rtt') &&
                    chartModel.singleRttPaths.p95Polygons.map((pts) => (
                      <polygon key={pts.slice(0, 24)} points={pts} fill={theme.palette.primary.main} fillOpacity={0.14} />
                    ))}
                  {isVisible('p95Rtt') && chartModel.singleRttPaths.p95LinePath && (
                    <path
                      d={chartModel.singleRttPaths.p95LinePath}
                      fill="none"
                      stroke={theme.palette.primary.main}
                      strokeOpacity={0.5}
                      strokeWidth={1.15}
                      strokeDasharray="3 2"
                    />
                  )}
                  {isVisible('directRtt') && chartModel.directRttPath && (
                    <path
                      d={chartModel.directRttPath}
                      fill="none"
                      stroke={DIRECT_RTT_COLOR}
                      strokeWidth={1.55}
                      strokeDasharray="4 3"
                      strokeLinecap="round"
                    />
                  )}
                  {isVisible('avgRtt') && chartModel.singleRttPaths.avgPath && (
                    <path
                      d={chartModel.singleRttPaths.avgPath}
                      fill="none"
                      stroke={theme.palette.primary.main}
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </g>
              )}

              {multiMode &&
                chartModel.multiRttPaths.map((mp) =>
                  mp.path ? (
                    <path
                      key={`mr-${mp.proxy}`}
                      d={mp.path}
                      fill="none"
                      stroke={mp.color}
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null,
                )}

              {multiMode && isVisible('directRtt') && chartModel.directRttPath && (
                <path
                  d={chartModel.directRttPath}
                  fill="none"
                  stroke={DIRECT_RTT_COLOR}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              )}

              {/* 100% 断连无有效延迟点标记在底边 */}
              {chartModel.zeroRttTimes.map((z) => (
                <circle
                  key={`zr-${z.proxy}-${z.time}`}
                  cx={xAt(z.time)}
                  cy={RTT_PAD_T + chartModel.rttDrawH}
                  r={2.5}
                  fill={theme.palette.background.paper}
                  stroke={palette.down}
                  strokeWidth={1.4}
                />
              ))}

              {/* 时间刻度 */}
              {chartModel.ticks.map((t) => (
                <text
                  key={`${t.text}-${t.x.toFixed(1)}`}
                  x={t.x}
                  y={RTT_H - 6}
                  textAnchor={t.anchor}
                  fontSize={11}
                  fill={theme.palette.text.secondary}
                >
                  {t.text}
                </text>
              ))}

              {/* 悬停延迟高亮点 */}
              {hoverInfo?.singleBucket && isVisible('avgRtt') && hoverInfo.singleBucket.avgRtt > 0 && (
                <circle
                  cx={hoverInfo.px}
                  cy={chartModel.yRtt(hoverInfo.singleBucket.avgRtt)}
                  r={4.5}
                  fill={theme.palette.primary.main}
                  stroke={theme.palette.background.paper}
                  strokeWidth={1.8}
                />
              )}
              {hoverInfo?.singleBucket && isVisible('p95Rtt') && hoverInfo.singleBucket.p95Rtt > 0 && (
                <circle
                  cx={hoverInfo.px}
                  cy={chartModel.yRtt(hoverInfo.singleBucket.p95Rtt)}
                  r={3.5}
                  fill={theme.palette.background.paper}
                  stroke={theme.palette.primary.main}
                  strokeWidth={1.6}
                />
              )}
              {hoverInfo?.multiCluster &&
                hoverInfo.multiCluster.rows.map((row) =>
                  row.bucket.avgRtt > 0 ? (
                    <circle
                      key={`hr-${row.proxy}`}
                      cx={hoverInfo.px}
                      cy={chartModel.yRtt(row.bucket.avgRtt)}
                      r={4}
                      fill={row.color}
                      stroke={theme.palette.background.paper}
                      strokeWidth={1.6}
                    />
                  ) : null,
                )}
            </svg>
          </Box>
        )}

        {/* 全高度贯通垂直十字准线 */}
        {hoverInfo && !brushBox && (
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              bottom: showRtt ? 22 : 18,
              left: hoverInfo.px,
              width: 0,
              borderLeft: `1.2px dashed ${alpha(theme.palette.text.primary, 0.55)}`,
              pointerEvents: 'none',
              zIndex: 8,
            }}
          />
        )}

        {/* 全高度拖拽框选遮罩 */}
        {brushBox && (
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              bottom: showRtt ? 22 : 18,
              left: brushBox.x1,
              width: Math.max(2, brushBox.x2 - brushBox.x1),
              bgcolor: alpha(theme.palette.primary.main, isDark ? 0.2 : 0.12),
              borderLeft: `1.5px solid ${theme.palette.primary.main}`,
              borderRight: `1.5px solid ${theme.palette.primary.main}`,
              pointerEvents: 'none',
              zIndex: 12,
            }}
          >
            <Box
              sx={{
                position: 'absolute',
                top: 4,
                left: '50%',
                transform: 'translateX(-50%)',
                px: 0.75,
                py: 0.15,
                borderRadius: 0.75,
                bgcolor: 'primary.main',
                color: 'primary.contrastText',
                fontSize: 10,
                fontWeight: 700,
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {`${fmtShortTime(brushBox.t1, viewSpanHours, viewSpanHours < 1)} – ${fmtShortTime(brushBox.t2, viewSpanHours, viewSpanHours < 1)} (${fmtDuration(brushBox.t2 - brushBox.t1)})`}
            </Box>
          </Box>
        )}

        {/* 浮层 Tooltip */}
        {hoverInfo?.gap && !brushBox && (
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
              top: Math.max(12, Math.min(hoverInfo.stageH - 44, hoverInfo.py - 14)),
            }}
          >
            <Typography variant="caption" color="text.secondary">
              {msg.speedtest.monGapTooltipFmt.replace('{dur}', fmtDuration(hoverInfo.gap.end - hoverInfo.gap.start))}
            </Typography>
          </Box>
        )}

        {hoverInfo?.singleBucket && !brushBox && (() => {
          const b = hoverInfo.singleBucket
          const s = b.representative
          const isMerged = b.count > 1
          const diag = diagnose(b.peakLoss, b.hasDirect, b.directLossRate)
          const vis = getLossVisualState(b.peakLoss, alertThreshold, isDark)
          const tipW = 276
          const estH = isMerged ? 236 : 216
          const left = hoverInfo.px + 14 + tipW > hoverInfo.stageW ? hoverInfo.px - tipW - 14 : hoverInfo.px + 14
          const top = Math.max(6, Math.min(hoverInfo.stageH - estH, hoverInfo.py - estH / 2))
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
              <Stack spacing={0.7}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', pb: 0.55, borderBottom: 1, borderColor: 'divider' }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {isMerged
                      ? `${fmtShortTime(b.startTime, viewSpanHours, chartModel.hasShortSpan)} – ${fmtShortTime(b.endTime, viewSpanHours, chartModel.hasShortSpan)}`
                      : fmtDateTime(s.time, chartModel.hasShortSpan)}
                  </Typography>
                  <Stack direction="row" spacing={0.5}>
                    {isMerged && (
                      <Box sx={{ px: 0.55, py: 0.08, borderRadius: 0.75, fontSize: 10, fontWeight: 600, bgcolor: alpha(theme.palette.info.main, 0.14), color: 'info.main' }}>
                        {`${b.count} pts`}
                      </Box>
                    )}
                    <Box sx={{ px: 0.55, py: 0.08, borderRadius: 0.75, border: 1, borderColor: 'divider', fontSize: 10, color: 'text.secondary', textTransform: 'uppercase' }}>
                      {s.probe_mode}
                    </Box>
                    {b.burstVerified && (
                      <Box sx={{ px: 0.55, py: 0.08, borderRadius: 0.75, fontSize: 10, fontWeight: 600, bgcolor: alpha(theme.palette.error.main, 0.14), color: 'error.main' }}>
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

                <Stack spacing={0.3} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="caption" color="text.secondary">
                      {isMerged
                        ? `${msg.speedtest.monTooltipProxyLoss} (${msg.speedtest.monPeakAvgLabel})`
                        : msg.speedtest.monTooltipProxyLoss}
                    </Typography>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: vis.fill }}>
                      {isMerged
                        ? `${b.peakLoss.toFixed(1)}% / ${b.avgLoss.toFixed(1)}%`
                        : `${b.peakLoss.toFixed(1)}%`}{' '}
                      <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>
                        ({b.received}/{b.sent}
                        {b.outOfOrder > 0 ? ` · ${msg.speedtest.monTooltipOooFmt.replace('{n}', String(b.outOfOrder))}` : ''})
                      </Box>
                    </Typography>
                  </Stack>
                  {b.hasDirect && (
                    <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="caption" color="text.secondary">
                        {msg.speedtest.monTooltipDirectLoss}
                        {dLabel ? ` (${dLabel})` : ''}
                      </Typography>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: DIRECT_LOSS_COLOR }}>
                        {b.directLossRate.toFixed(1)}%
                      </Typography>
                    </Stack>
                  )}
                </Stack>

                <Box
                  sx={{
                    pt: 0.55,
                    borderTop: 1,
                    borderColor: 'divider',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    columnGap: 1.5,
                    rowGap: 0.2,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <Kv label={msg.speedtest.monTooltipAvg} value={b.avgRtt > 0 ? `${Math.round(b.avgRtt)} ms` : '-'} bold />
                  <Kv label={msg.speedtest.monTooltipP95} value={b.p95Rtt > 0 ? `${Math.round(b.p95Rtt)} ms` : '-'} bold />
                  <Kv label={msg.speedtest.monTooltipJitter} value={b.jitter > 0 ? `${Math.round(b.jitter)} ms` : '-'} />
                  {b.hasDirect && b.directAvgRtt > 0 && (
                    <Kv label={msg.speedtest.monTooltipDirect} value={`${Math.round(b.directAvgRtt)} ms`} />
                  )}
                </Box>

                <Box
                  sx={{
                    px: 0.9,
                    py: 0.45,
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

                {isMerged && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                    {msg.speedtest.monZoomExpandHint}
                  </Typography>
                )}
              </Stack>
            </Box>
          )
        })()}

        {hoverInfo?.multiCluster && !brushBox && (() => {
          const c = hoverInfo.multiCluster
          const sortedRows = c.rows
            .slice()
            .sort((a, b) => b.bucket.peakLoss - a.bucket.peakLoss || b.bucket.avgRtt - a.bucket.avgRtt)
          const tipW = 282
          const estH = 72 + Math.min(8, sortedRows.length) * 23 + (c.direct ? 26 : 0) + (c.isMerged ? 20 : 0)
          const left = hoverInfo.px + 14 + tipW > hoverInfo.stageW ? hoverInfo.px - tipW - 14 : hoverInfo.px + 14
          const top = Math.max(6, Math.min(hoverInfo.stageH - estH, hoverInfo.py - estH / 2))
          const dLabel = shortTargetLabel(c.direct?.representative.target)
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
              <Stack spacing={0.6}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', pb: 0.45, borderBottom: 1, borderColor: 'divider' }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {c.isMerged
                      ? `${fmtShortTime(c.startTime, viewSpanHours, chartModel.hasShortSpan)} – ${fmtShortTime(c.endTime, viewSpanHours, chartModel.hasShortSpan)}`
                      : fmtDateTime(c.time, chartModel.hasShortSpan)}
                  </Typography>
                  {c.isMerged && (
                    <Box sx={{ px: 0.55, py: 0.08, borderRadius: 0.75, fontSize: 10, fontWeight: 600, bgcolor: alpha(theme.palette.info.main, 0.14), color: 'info.main' }}>
                      {msg.speedtest.monMergedBadge}
                    </Box>
                  )}
                </Stack>

                <Stack spacing={0.35} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {sortedRows.slice(0, 8).map(({ proxy, color, bucket }) => {
                    const vis = getLossVisualState(bucket.peakLoss, alertThreshold, isDark)
                    return (
                      <Stack key={proxy} direction="row" spacing={0.75} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', minWidth: 0 }}>
                          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
                          <Typography variant="caption" noWrap>
                            {proxy}
                          </Typography>
                        </Stack>
                        <Typography variant="caption" sx={{ flexShrink: 0 }}>
                          <Box component="span" sx={{ fontWeight: 700, color: vis.fill }}>
                            {bucket.peakLoss.toFixed(1)}%
                          </Box>
                          <Box component="span" color="text.secondary">
                            {bucket.avgRtt > 0 ? ` · ${Math.round(bucket.avgRtt)}ms` : ' · --'}
                          </Box>
                        </Typography>
                      </Stack>
                    )
                  })}
                </Stack>

                {c.direct && (
                  <Stack
                    direction="row"
                    sx={{
                      pt: 0.45,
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
                      {c.direct.peakLoss.toFixed(1)}%
                      {c.direct.avgRtt > 0 ? ` · ${Math.round(c.direct.avgRtt)}ms` : ''}
                    </Typography>
                  </Stack>
                )}

                {c.isMerged && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                    {msg.speedtest.monZoomExpandHint}
                  </Typography>
                )}
              </Stack>
            </Box>
          )
        })()}
      </Box>

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: 'block', mt: 1, pt: 0.75, borderTop: 1, borderColor: 'divider', fontSize: 11 }}
      >
        {msg.speedtest.monTooltipHint}
      </Typography>
    </Box>
  )
}

const StateSwatch = ({
  color,
  capColor,
  label,
}: {
  color: string
  capColor?: string
  label: string
}) => (
  <Stack direction="row" spacing={0.45} sx={{ alignItems: 'center' }}>
    <Box sx={{ width: 9, height: 9, borderRadius: 0.6, bgcolor: color, overflow: 'hidden', position: 'relative' }}>
      {capColor && (
        <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2.5, bgcolor: capColor }} />
      )}
    </Box>
    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
      {label}
    </Typography>
  </Stack>
)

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
      gap: 0.55,
      px: 0.8,
      py: 0.2,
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
