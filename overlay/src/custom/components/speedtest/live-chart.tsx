import { Box, Card, CardContent, Stack, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useEffect, useId, useRef, useState } from 'react'

import type { SpeedTestPhase } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

import { formatSpeedFull } from './format'

export interface SpeedPoint {
  x: number
  y: number
}

interface LiveChartProps {
  downloadPoints: SpeedPoint[]
  uploadPoints: SpeedPoint[]
  downloadPeak: number
  uploadPeak: number
  downloadAvg: number
  uploadAvg: number
  activePhase: SpeedTestPhase
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function smoothThroughputPoints(points: SpeedPoint[], maxPoints = 36): SpeedPoint[] {
  const len = points.length
  if (len < 2) return []

  const firstX = clamp(points[0].x, 0, 1)
  const lastX = clamp(points[len - 1].x, 0, 1)
  const span = lastX - firstX
  if (span <= 1e-6) return []

  const sampled: SpeedPoint[] = []
  if (len <= maxPoints) {
    const minStep = span * 0.012
    sampled.push({ x: firstX, y: Math.max(0, points[0].y) })
    for (let i = 1; i < len - 1; i++) {
      const x = clamp(points[i].x, 0, 1)
      const y = Math.max(0, points[i].y)
      if (x - sampled[sampled.length - 1].x < minStep || x >= lastX - 1e-6) continue
      sampled.push({ x, y })
    }
    if (lastX > sampled[sampled.length - 1].x + 1e-6) {
      sampled.push({ x: lastX, y: Math.max(0, points[len - 1].y) })
    } else {
      sampled[sampled.length - 1] = { x: lastX, y: Math.max(0, points[len - 1].y) }
    }
  } else {
    const bucketCount = Math.max(2, maxPoints - 2)
    const sumX = new Array<number>(bucketCount).fill(0)
    const sumY = new Array<number>(bucketCount).fill(0)
    const counts = new Array<number>(bucketCount).fill(0)

    for (let i = 1; i < len - 1; i++) {
      const x = clamp(points[i].x, 0, 1)
      const y = Math.max(0, points[i].y)
      const norm = clamp((x - firstX) / span, 0, 0.999999)
      const bucket = Math.floor(norm * bucketCount)
      sumX[bucket] += x
      sumY[bucket] += y
      counts[bucket]++
    }

    sampled.push({ x: firstX, y: Math.max(0, points[0].y) })
    for (let i = 0; i < bucketCount; i++) {
      const count = counts[i]
      if (count === 0) continue
      const bx = sumX[i] / count
      if (bx <= sampled[sampled.length - 1].x + 1e-6 || bx >= lastX - 1e-6) continue
      sampled.push({ x: bx, y: sumY[i] / count })
    }
    if (lastX > sampled[sampled.length - 1].x + 1e-6) {
      sampled.push({ x: lastX, y: Math.max(0, points[len - 1].y) })
    } else {
      sampled[sampled.length - 1] = { x: lastX, y: Math.max(0, points[len - 1].y) }
    }
  }

  const n = sampled.length
  if (n < 3) return sampled

  let current = sampled
  for (let pass = 0; pass < 2; pass++) {
    const next: SpeedPoint[] = new Array(n)
    next[0] = current[0]
    next[n - 1] = current[n - 1]
    for (let i = 1; i < n - 1; i++) {
      const y = current[i - 1].y * 0.2 + current[i].y * 0.6 + current[i + 1].y * 0.2
      next[i] = { x: current[i].x, y: Math.max(0, y) }
    }
    current = next
  }
  return current
}

function buildMonotoneSplinePath(
  coords: Array<{ x: number; y: number }>,
  minY: number,
  maxY: number,
): string {
  const n = coords.length
  if (n === 0) return ''
  if (n === 1) return `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`

  const dx = new Array<number>(n - 1)
  const slopes = new Array<number>(n - 1)
  for (let i = 0; i < n - 1; i++) {
    const stepX = coords[i + 1].x - coords[i].x
    dx[i] = stepX
    slopes[i] = stepX > 1e-6 ? (coords[i + 1].y - coords[i].y) / stepX : 0
  }

  const m = new Array<number>(n)
  m[0] = slopes[0]
  m[n - 1] = slopes[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      m[i] = 0
    } else {
      const w1 = 2 * dx[i] + dx[i - 1]
      const w2 = dx[i] + 2 * dx[i - 1]
      m[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i])
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const s = slopes[i]
    if (Math.abs(s) <= 1e-9) {
      m[i] = 0
      m[i + 1] = 0
    } else {
      const a = m[i] / s
      const b = m[i + 1] / s
      const h = Math.hypot(a, b)
      if (h > 3) {
        const t = 3 / h
        m[i] = t * a * s
        m[i + 1] = t * b * s
      }
    }
  }

  const cmds: string[] = [`M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`]
  for (let i = 0; i < n - 1; i++) {
    const seg = dx[i] / 3
    const cp1x = coords[i].x + seg
    const cp1y = clamp(coords[i].y + m[i] * seg, minY, maxY)
    const cp2x = coords[i + 1].x - seg
    const cp2y = clamp(coords[i + 1].y - m[i + 1] * seg, minY, maxY)
    cmds.push(
      `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${coords[i + 1].x.toFixed(2)} ${coords[i + 1].y.toFixed(2)}`,
    )
  }
  return cmds.join(' ')
}

const ThroughputLane = ({
  label,
  points,
  peak,
  avg,
  color,
  active,
}: {
  label: string
  points: SpeedPoint[]
  peak: number
  avg: number
  color: string
  active: boolean
}) => {
  const theme = useTheme()
  const msg = useCustomMessages()
  const gradId = useId()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(420)
  const height = 68

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width)
      if (w > 0) setBoxWidth(w)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const effectivePeak = Math.max(
    peak,
    points.reduce((acc, p) => Math.max(acc, p.y), 0),
  )
  const effectiveAvg =
    avg > 0
      ? avg
      : points.length > 0
        ? points.reduce((acc, p) => acc + p.y, 0) / points.length
        : 0

  const prepared = smoothThroughputPoints(points)
  const padLeft = 4
  const padRight = 6
  const padTop = 6
  const padBottom = 3
  const drawW = Math.max(1, boxWidth - padLeft - padRight)
  const drawH = Math.max(1, height - padTop - padBottom)

  let maxVal = effectivePeak
  for (const pt of prepared) {
    if (pt.y > maxVal) maxVal = pt.y
  }
  maxVal = Math.max(maxVal * 1.15, 1)

  const coords = prepared.map((pt) => ({
    x: padLeft + pt.x * drawW,
    y: clamp(height - padBottom - (pt.y / maxVal) * drawH, padTop * 0.5, height - padBottom),
  }))

  const strokePath = coords.length >= 2 ? buildMonotoneSplinePath(coords, padTop * 0.5, height - padBottom) : ''
  const fillPath =
    strokePath && coords.length >= 2
      ? `${strokePath} L ${coords[coords.length - 1].x.toFixed(2)} ${height} L ${coords[0].x.toFixed(2)} ${height} Z`
      : ''

  const avgY =
    effectiveAvg > 0 && points.length >= 3
      ? clamp(height - padBottom - (effectiveAvg / maxVal) * drawH, padTop, height - padBottom)
      : null

  const lastCoord = coords.length > 0 ? coords[coords.length - 1] : null

  return (
    <Box
      sx={{
        px: 1.5,
        py: 1,
        borderRadius: 1.5,
        bgcolor:
          theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.025)',
        border: 1,
        borderColor: active ? alpha(color, 0.48) : 'divider',
        transition: 'border-color 0.2s ease',
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color }} />
          <Typography variant="caption" sx={{ color, fontWeight: 600 }}>
            {label}
          </Typography>
        </Stack>

        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {effectivePeak > 0 ? (
            <>
              {effectiveAvg > 0 && (
                <>
                  {msg.speedtest.average}{' '}
                  <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>
                    {formatSpeedFull(effectiveAvg)}
                  </Box>
                  {' · '}
                </>
              )}
              {msg.speedtest.peak}{' '}
              <Box component="span" sx={{ color, fontWeight: 700 }}>
                {formatSpeedFull(effectivePeak)}
              </Box>
            </>
          ) : (
            '—'
          )}
        </Typography>
      </Stack>

      <Box ref={containerRef} sx={{ width: '100%', height }}>
        <svg width={boxWidth} height={height} viewBox={`0 0 ${boxWidth} ${height}`}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>

          {[1, 2].map((r) => (
            <line
              key={`h-${r}`}
              x1={0}
              y1={(height / 3) * r}
              x2={boxWidth}
              y2={(height / 3) * r}
              stroke={theme.palette.divider}
              strokeDasharray="2 3"
              strokeWidth={1}
            />
          ))}
          {[1, 2, 3, 4, 5].map((c) => (
            <line
              key={`v-${c}`}
              x1={(boxWidth / 6) * c}
              y1={0}
              x2={(boxWidth / 6) * c}
              y2={height}
              stroke={theme.palette.divider}
              strokeDasharray="2 3"
              strokeWidth={1}
            />
          ))}

          {avgY !== null && (
            <line
              x1={0}
              y1={avgY}
              x2={boxWidth}
              y2={avgY}
              stroke={alpha(color, 0.45)}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}

          {fillPath && <path d={fillPath} fill={`url(#${gradId})`} />}
          {strokePath && (
            <path
              d={strokePath}
              fill="none"
              stroke={color}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {lastCoord && (
            <>
              <circle cx={lastCoord.x} cy={lastCoord.y} r={4.5} fill={alpha(color, 0.25)} />
              <circle cx={lastCoord.x} cy={lastCoord.y} r={2.2} fill={color} />
            </>
          )}
        </svg>
      </Box>
    </Box>
  )
}

export const LiveChart = ({
  downloadPoints,
  uploadPoints,
  downloadPeak,
  uploadPeak,
  downloadAvg,
  uploadAvg,
  activePhase,
}: LiveChartProps) => {
  const theme = useTheme()
  const msg = useCustomMessages()

  return (
    <Card variant="outlined">
      <CardContent sx={{ pb: '14px !important' }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
          {msg.speedtest.liveCurveTitle}
        </Typography>
        <Stack spacing={1}>
          <ThroughputLane
            label={msg.speedtest.download}
            points={downloadPoints}
            peak={downloadPeak}
            avg={downloadAvg}
            color={theme.palette.primary.main}
            active={activePhase === 'download'}
          />
          <ThroughputLane
            label={msg.speedtest.upload}
            points={uploadPoints}
            peak={uploadPeak}
            avg={uploadAvg}
            color={theme.palette.secondary.main}
            active={activePhase === 'upload'}
          />
        </Stack>
      </CardContent>
    </Card>
  )
}
