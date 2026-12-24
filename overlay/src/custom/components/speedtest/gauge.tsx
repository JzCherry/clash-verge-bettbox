import { Box, Chip, LinearProgress, Stack, Typography, useTheme } from '@mui/material'

import type { SpeedTestPhase } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

import {
  GAUGE_MARKS,
  formatSpeedUnit,
  formatSpeedValue,
  gaugeProgressFromBps,
} from './format'

interface SpeedGaugeProps {
  bps: number
  phase: SpeedTestPhase
  progress: number
  running: boolean
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polarToCartesian(cx, cy, r, endDeg)
  const end = polarToCartesian(cx, cy, r, startDeg)
  const largeArc = endDeg - startDeg <= 180 ? '0' : '1'
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`
}

export const SpeedGauge = ({ bps, phase, progress, running }: SpeedGaugeProps) => {
  const theme = useTheme()
  const msg = useCustomMessages()

  const size = 256
  const cx = size / 2
  const cy = size / 2 + 8
  const radius = 96
  const startAngle = -130
  const endAngle = 130
  const span = endAngle - startAngle

  const ratio = gaugeProgressFromBps(bps)
  const valueAngle = startAngle + span * ratio

  const activeColor =
    phase === 'upload'
      ? theme.palette.secondary.main
      : phase === 'latency' || phase === 'packetloss'
        ? theme.palette.info.main
        : theme.palette.primary.main

  const phaseText =
    phase === 'connecting'
      ? msg.speedtest.connecting
      : phase === 'latency'
        ? msg.speedtest.latencyPhase
        : phase === 'packetloss'
          ? msg.speedtest.packetLossPhase
          : phase === 'download'
            ? msg.speedtest.downloadPhase
            : phase === 'upload'
              ? msg.speedtest.uploadPhase
              : msg.speedtest.donePhase

  const trackPath = describeArc(cx, cy, radius, startAngle, endAngle)
  const fillPath = ratio > 0.002 ? describeArc(cx, cy, radius, startAngle, valueAngle) : ''

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
      <Box sx={{ position: 'relative', width: size, height: 224 }}>
        <svg width={size} height={224} viewBox={`0 0 ${size} 224`}>
          <path
            d={trackPath}
            fill="none"
            stroke={theme.palette.action.hover}
            strokeWidth={14}
            strokeLinecap="round"
          />
          {fillPath && (
            <path
              d={fillPath}
              fill="none"
              stroke={activeColor}
              strokeWidth={14}
              strokeLinecap="round"
            />
          )}

          {GAUGE_MARKS.map((mark, idx) => {
            const frac = idx / (GAUGE_MARKS.length - 1)
            const angle = startAngle + span * frac
            const pt = polarToCartesian(cx, cy, radius + 20, angle)
            const label = mark >= 1000 ? '1G' : String(mark)
            return (
              <text
                key={mark}
                x={pt.x}
                y={pt.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fill={theme.palette.text.secondary}
                fontSize={10}
              >
                {label}
              </text>
            )
          })}
        </svg>

        <Stack
          spacing={0.5}
          sx={{
            position: 'absolute',
            inset: 0,
            alignItems: 'center',
            justifyContent: 'center',
            pt: 2,
            pointerEvents: 'none',
          }}
        >
          <Chip
            size="small"
            label={phaseText}
            color={phase === 'upload' ? 'secondary' : 'primary'}
            variant={running ? 'filled' : 'outlined'}
            sx={{ height: 22, fontSize: 11 }}
          />
          <Typography
            variant="h3"
            sx={{
              fontWeight: 800,
              lineHeight: 1.05,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: -0.5,
            }}
          >
            {formatSpeedValue(bps)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
            {formatSpeedUnit(bps)}
          </Typography>
        </Stack>
      </Box>

      {running && (
        <Box sx={{ width: '100%', maxWidth: 220, mt: 0.5 }}>
          <LinearProgress
            variant={phase === 'connecting' ? 'indeterminate' : 'determinate'}
            value={Math.min(100, Math.max(0, Math.round(progress * 100)))}
            color={phase === 'upload' ? 'secondary' : 'primary'}
            sx={{ height: 5, borderRadius: 3 }}
          />
        </Box>
      )}
    </Box>
  )
}
