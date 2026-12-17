import { Box, Card, CardContent, Divider, Stack, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'

import type { TrafficStatsResult } from '@/custom/api/traffic'
import { useCustomMessages } from '@/custom/i18n'

import { formatBytes, formatBytesParts } from './format'

interface OverviewChartProps {
  result: TrafficStatsResult
}

export const OverviewChart = ({ result }: OverviewChartProps) => {
  const theme = useTheme()
  const msg = useCustomMessages()

  const total = Math.max(0, result.up + result.down)
  const proxyTotal = Math.max(0, result.proxy_up + result.proxy_down)
  const directTotal = Math.max(0, total - proxyTotal)
  const totalParts = formatBytesParts(total)

  const upColor = theme.palette.primary.main
  const downColor = theme.palette.secondary.main
  const trackColor = theme.palette.action.hover
  const proxyColor = alpha(theme.palette.primary.main, 0.85)
  const directColor =
    theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.28)' : 'rgba(0, 0, 0, 0.22)'
  const barTrackColor =
    theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)'

  const size = 128
  const strokeWidth = 12
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius

  const upRatio = total > 0 ? result.up / total : 0
  const downRatio = total > 0 ? result.down / total : 0
  const upLen = circumference * upRatio
  const downLen = circumference * downRatio

  const proxyPct = total > 0 ? Math.round((proxyTotal / total) * 100) : 0
  const directPct = total > 0 ? Math.max(0, 100 - proxyPct) : 0

  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>
          {msg.traffic.total}
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} sx={{ alignItems: 'center' }}>
          <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={trackColor}
                strokeWidth={strokeWidth}
              />
              {downLen > 0 && (
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={downColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${downLen} ${circumference}`}
                  strokeDashoffset={0}
                  strokeLinecap="butt"
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              )}
              {upLen > 0 && (
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={upColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${upLen} ${circumference}`}
                  strokeDashoffset={-downLen}
                  strokeLinecap="butt"
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              )}
            </svg>

            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.1 }}>
                {totalParts.value}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {totalParts.unit}
              </Typography>
            </Box>
          </Box>

          <Stack spacing={1.25} sx={{ flex: 1, width: '100%' }}>
            <LegendRow color={upColor} label={msg.traffic.upload} value={formatBytes(result.up)} />
            <LegendRow
              color={downColor}
              label={msg.traffic.download}
              value={formatBytes(result.down)}
            />

            <Divider sx={{ my: 0.5 }} />

            <Box sx={{ pt: 0.5 }}>
              <Stack
                direction="row"
                spacing={1.5}
                sx={{
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  rowGap: 0.5,
                  mb: 0.85,
                }}
              >
                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                  <Box
                    sx={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      bgcolor: proxyColor,
                      flexShrink: 0,
                    }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {msg.traffic.proxyTraffic} {formatBytes(proxyTotal)} ({proxyPct}%)
                  </Typography>
                </Stack>

                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                  <Box
                    sx={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      bgcolor: directColor,
                      flexShrink: 0,
                    }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {msg.traffic.directTraffic} {formatBytes(directTotal)}
                  </Typography>
                </Stack>
              </Stack>

              <Box
                sx={{
                  width: '100%',
                  height: 7,
                  borderRadius: 999,
                  bgcolor: barTrackColor,
                  overflow: 'hidden',
                  display: 'flex',
                  gap: proxyTotal > 0 && directTotal > 0 ? '2px' : 0,
                }}
              >
                {proxyTotal > 0 && (
                  <Box
                    sx={{
                      width: `${proxyPct}%`,
                      height: '100%',
                      bgcolor: proxyColor,
                      borderRadius: 999,
                      transition: 'width 200ms ease',
                    }}
                  />
                )}
                {directTotal > 0 && (
                  <Box
                    sx={{
                      width: `${directPct}%`,
                      height: '100%',
                      bgcolor: directColor,
                      borderRadius: 999,
                      transition: 'width 200ms ease',
                    }}
                  />
                )}
              </Box>
            </Box>

            {result.rule_hits > 0 && (
              <Typography variant="caption" color="text.secondary">
                {msg.traffic.totalHits}: <strong>{result.rule_hits.toLocaleString()}</strong>
              </Typography>
            )}
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  )
}

const LegendRow = ({
  color,
  label,
  value,
}: {
  color: string
  label: string
  value: string
}) => (
  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <Box
        sx={{
          width: 10,
          height: 10,
          borderRadius: '50%',
          bgcolor: color,
          flexShrink: 0,
        }}
      />
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Stack>
    <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
      {value}
    </Typography>
  </Stack>
)
