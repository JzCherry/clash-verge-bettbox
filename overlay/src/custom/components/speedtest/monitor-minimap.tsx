import { Box, Stack, Typography } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from 'react'

import type { MonitorSample } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

import { clampZoomWindow, getLossVisualState } from './monitor-chart-utils'

interface MonitorMinimapProps {
  samples: MonitorSample[]
  hiddenProxies: Record<string, boolean>
  multiMode: boolean
  alertThreshold: number
  fullMinT: number
  fullMaxT: number
  viewStart: number
  viewEnd: number
  isZoomed: boolean
  minSpanMs: number
  chartWidth: number
  padL: number
  padR: number
  hoverTime: number | null
  onZoomChange: (range: [number, number] | null) => void
}

type DragMode = 'none' | 'create' | 'move' | 'left' | 'right'

const STRIP_H = 30
const HANDLE_HIT_PX = 9

export const MonitorMinimap = ({
  samples,
  hiddenProxies,
  multiMode,
  alertThreshold,
  fullMinT,
  fullMaxT,
  viewStart,
  viewEnd,
  isZoomed,
  minSpanMs,
  chartWidth,
  padL,
  padR,
  hoverTime,
  onZoomChange,
}: MonitorMinimapProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<{
    mode: DragMode
    startX: number
    startViewStart: number
    startViewEnd: number
    moved: boolean
  }>({
    mode: 'none',
    startX: 0,
    startViewStart: fullMinT,
    startViewEnd: fullMaxT,
    moved: false,
  })
  const [cursorStyle, setCursorStyle] = useState<'crosshair' | 'grab' | 'grabbing' | 'ew-resize'>('crosshair')

  const drawW = Math.max(40, chartWidth - padL - padR)
  const fullSpan = Math.max(1, fullMaxT - fullMinT)
  const xAt = (t: number) => padL + ((t - fullMinT) / fullSpan) * drawW
  const timeAt = (x: number) => {
    const clamped = Math.max(padL, Math.min(padL + drawW, x))
    return fullMinT + ((clamped - padL) / drawW) * fullSpan
  }

  const slots = useMemo(() => {
    const count = Math.max(36, Math.min(108, Math.floor(drawW / 7)))
    const slotW = drawW / count
    const worstArr = new Array<number>(count).fill(-1)
    for (const s of samples) {
      if (multiMode && hiddenProxies[`node:${s.proxy}`]) continue
      const idx = Math.max(
        0,
        Math.min(count - 1, Math.floor(((s.time - fullMinT) / fullSpan) * count)),
      )
      if (s.loss_rate > worstArr[idx]) {
        worstArr[idx] = s.loss_rate
      }
    }
    return worstArr.map((worst, i) => ({
      i,
      worst,
      x: padL + i * slotW + 0.6,
      w: Math.max(1.4, slotW - 1.2),
    }))
  }, [samples, hiddenProxies, multiMode, drawW, fullMinT, fullSpan, padL])

  const selX1 = Math.max(padL, xAt(viewStart))
  const selX2 = Math.min(padL + drawW, xAt(viewEnd))
  const selW = Math.max(8, selX2 - selX1)

  const getLocalX = (e: ReactPointerEvent<SVGSVGElement>): number => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return padL
    return ((e.clientX - rect.left) / rect.width) * chartWidth
  }

  const resolveHitMode = (x: number): DragMode => {
    if (!isZoomed) return 'create'
    if (Math.abs(x - selX1) <= HANDLE_HIT_PX) return 'left'
    if (Math.abs(x - selX2) <= HANDLE_HIT_PX) return 'right'
    if (x > selX1 && x < selX2) return 'move'
    return 'create'
  }

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const x = getLocalX(e)
    if (x < padL - 6 || x > padL + drawW + 6) return
    const mode = resolveHitMode(x)
    dragRef.current = {
      mode,
      startX: x,
      startViewStart: viewStart,
      startViewEnd: viewEnd,
      moved: false,
    }
    if (mode === 'move') setCursorStyle('grabbing')
    else if (mode === 'left' || mode === 'right') setCursorStyle('ew-resize')
    else setCursorStyle('crosshair')
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const x = getLocalX(e)
    const drag = dragRef.current
    if (drag.mode === 'none') {
      const hit = resolveHitMode(x)
      if (hit === 'left' || hit === 'right') setCursorStyle('ew-resize')
      else if (hit === 'move') setCursorStyle('grab')
      else setCursorStyle('crosshair')
      return
    }

    const dx = x - drag.startX
    if (Math.abs(dx) > 3) drag.moved = true
    const dt = (dx / drawW) * fullSpan

    if (drag.mode === 'move') {
      const span = drag.startViewEnd - drag.startViewStart
      let nextS = drag.startViewStart + dt
      let nextE = nextS + span
      if (nextS < fullMinT) {
        nextS = fullMinT
        nextE = fullMinT + span
      }
      if (nextE > fullMaxT) {
        nextE = fullMaxT
        nextS = fullMaxT - span
      }
      onZoomChange(clampZoomWindow(nextS, nextE, fullMinT, fullMaxT, minSpanMs))
    } else if (drag.mode === 'left') {
      const nextS = Math.min(drag.startViewEnd - minSpanMs, Math.max(fullMinT, drag.startViewStart + dt))
      onZoomChange(clampZoomWindow(nextS, drag.startViewEnd, fullMinT, fullMaxT, minSpanMs))
    } else if (drag.mode === 'right') {
      const nextE = Math.max(drag.startViewStart + minSpanMs, Math.min(fullMaxT, drag.startViewEnd + dt))
      onZoomChange(clampZoomWindow(drag.startViewStart, nextE, fullMinT, fullMaxT, minSpanMs))
    } else if (drag.mode === 'create' && drag.moved) {
      const t1 = timeAt(drag.startX)
      const t2 = timeAt(x)
      onZoomChange(clampZoomWindow(t1, t2, fullMinT, fullMaxT, minSpanMs))
    }
  }

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (drag.mode === 'none') return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    // 单击选区外区域：将当前缩放窗口中心平滑平移到点击位置
    if (drag.mode === 'create' && !drag.moved && isZoomed) {
      const center = timeAt(drag.startX)
      const half = (viewEnd - viewStart) / 2
      onZoomChange(clampZoomWindow(center - half, center + half, fullMinT, fullMaxT, minSpanMs))
    }
    dragRef.current.mode = 'none'
    const nextHit = resolveHitMode(getLocalX(e))
    setCursorStyle(nextHit === 'left' || nextHit === 'right' ? 'ew-resize' : nextHit === 'move' ? 'grab' : 'crosshair')
  }

  const hoverX = hoverTime !== null && hoverTime >= fullMinT && hoverTime <= fullMaxT ? xAt(hoverTime) : null

  return (
    <Box sx={{ mb: 1.1 }}>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.4 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
          {msg.speedtest.monStripTitle}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, opacity: 0.85 }}>
          {msg.speedtest.monMinimapHint}
        </Typography>
      </Stack>

      <Box
        sx={{
          width: '100%',
          height: STRIP_H,
          borderRadius: 1.25,
          overflow: 'hidden',
          bgcolor: alpha(theme.palette.text.primary, isDark ? 0.04 : 0.025),
          border: 1,
          borderColor: 'divider',
        }}
      >
        <svg
          ref={svgRef}
          width={chartWidth}
          height={STRIP_H}
          viewBox={`0 0 ${chartWidth} ${STRIP_H}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={() => onZoomChange(null)}
          style={{ display: 'block', width: '100%', height: '100%', cursor: cursorStyle, touchAction: 'none' }}
        >
          {/* 全量心跳状态柱 */}
          {slots.map((slot) => {
            const isEmpty = slot.worst < 0
            const visual = isEmpty ? null : getLossVisualState(slot.worst, alertThreshold, isDark)
            const h = isEmpty
              ? 6
              : slot.worst === 0
                ? 10
                : slot.worst <= alertThreshold
                  ? 15
                  : slot.worst <= 20
                    ? 19
                    : 22
            const y = STRIP_H - 4 - h
            return (
              <rect
                key={slot.i}
                x={slot.x}
                y={y}
                width={slot.w}
                height={h}
                rx={1.5}
                fill={visual ? visual.fill : alpha(theme.palette.text.secondary, isDark ? 0.16 : 0.18)}
                fillOpacity={isEmpty ? 1 : 0.86}
              />
            )
          })}

          {/* 左侧 / 右侧未选中区域遮罩 */}
          {isZoomed && (
            <>
              <rect
                x={padL}
                y={0}
                width={Math.max(0, selX1 - padL)}
                height={STRIP_H}
                fill={isDark ? 'rgba(0,0,0,0.48)' : 'rgba(15,23,42,0.16)'}
              />
              <rect
                x={selX2}
                y={0}
                width={Math.max(0, padL + drawW - selX2)}
                height={STRIP_H}
                fill={isDark ? 'rgba(0,0,0,0.48)' : 'rgba(15,23,42,0.16)'}
              />
              {/* 选区框 */}
              <rect
                x={selX1}
                y={1}
                width={selW}
                height={STRIP_H - 2}
                rx={3}
                fill={alpha(theme.palette.primary.main, isDark ? 0.14 : 0.08)}
                stroke={theme.palette.primary.main}
                strokeWidth={1.6}
              />
              {/* 左右抓握把手 */}
              <rect
                x={selX1 - 3}
                y={5}
                width={6}
                height={STRIP_H - 10}
                rx={2.5}
                fill={theme.palette.primary.main}
                stroke={theme.palette.background.paper}
                strokeWidth={1}
              />
              <rect
                x={selX2 - 3}
                y={5}
                width={6}
                height={STRIP_H - 10}
                rx={2.5}
                fill={theme.palette.primary.main}
                stroke={theme.palette.background.paper}
                strokeWidth={1}
              />
            </>
          )}

          {/* 同步十字准线 */}
          {hoverX !== null && (
            <line
              x1={hoverX}
              y1={0}
              x2={hoverX}
              y2={STRIP_H}
              stroke={theme.palette.text.primary}
              strokeOpacity={0.65}
              strokeWidth={1.3}
              strokeDasharray="2 2"
            />
          )}
        </svg>
      </Box>
    </Box>
  )
}
