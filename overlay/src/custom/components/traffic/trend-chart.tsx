import { Box, Card, CardContent, Stack, Tooltip, Typography, useTheme } from '@mui/material'

import type { TrafficStatsPoint } from '@/custom/api/traffic'
import { useCustomMessages } from '@/custom/i18n'

import { type TrafficPeriod, formatBytes, shortSeriesLabel } from './format'

interface TrendChartProps {
  series: TrafficStatsPoint[]
  period: TrafficPeriod
  onSelectDay?: (dayKey: string) => void
  title?: string
}

export const TrendChart = ({ series, period, onSelectDay, title }: TrendChartProps) => {
  const theme = useTheme()
  const msg = useCustomMessages()

  const upColor = theme.palette.primary.main
  const downColor = theme.palette.secondary.main

  const maxTotal = series.reduce((acc, item) => Math.max(acc, item.up + item.down), 0)
  const clickable = period !== 'day' && Boolean(onSelectDay)

  const subtitle =
    period === 'day'
      ? msg.traffic.trendHourly
      : clickable
        ? `${msg.traffic.trendDaily} · ${msg.traffic.trendClickHint}`
        : msg.traffic.trendDaily

  const stepLabelEvery = period === 'day' ? 4 : series.length > 16 ? 5 : 2

  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={0.5}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1.5 }}
        >
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {title ?? msg.traffic.trendTitle}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {subtitle}
            </Typography>
          </Box>
          {maxTotal > 0 && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {msg.traffic.peakLabel}: {formatBytes(maxTotal)}
            </Typography>
          )}
        </Stack>

        {series.length === 0 ? (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {msg.traffic.emptyData}
            </Typography>
          </Box>
        ) : (
          <Box sx={{ width: '100%', pt: 1 }}>
            <Box
              sx={{
                position: 'relative',
                display: 'flex',
                alignItems: 'flex-end',
                gap: series.length > 20 ? '3px' : '6px',
                height: 150,
                px: 0.5,
                borderBottom: 1,
                borderColor: 'divider',
              }}
            >
              {[33, 66].map((pct) => (
                <Box
                  key={pct}
                  sx={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: `${pct}%`,
                    borderTop: '1px dashed',
                    borderColor: 'divider',
                    opacity: 0.6,
                    pointerEvents: 'none',
                  }}
                />
              ))}
              {series.map((point) => {
                const total = point.up + point.down
                const totalPct = maxTotal > 0 ? Math.max(total > 0 ? 4 : 0, (total / maxTotal) * 100) : 0
                const upPct = total > 0 ? (point.up / total) * 100 : 0
                const downPct = total > 0 ? 100 - upPct : 0
                const labelText = shortSeriesLabel(point.label, period)

                const tip = (
                  <Box sx={{ p: 0.25 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
                      {labelText}
                    </Typography>
                    <Typography variant="caption" sx={{ display: 'block' }}>
                      {msg.traffic.upload}: {formatBytes(point.up)}
                    </Typography>
                    <Typography variant="caption" sx={{ display: 'block' }}>
                      {msg.traffic.download}: {formatBytes(point.down)}
                    </Typography>
                    <Typography variant="caption" sx={{ display: 'block' }}>
                      {msg.traffic.total}: {formatBytes(total)}
                    </Typography>
                  </Box>
                )

                return (
                  <Tooltip key={point.label} title={tip} arrow placement="top">
                    <Box
                      onClick={() => {
                        if (clickable && onSelectDay) {
                          onSelectDay(point.label)
                        }
                      }}
                      sx={{
                        flex: 1,
                        height: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'flex-end',
                        cursor: clickable ? 'pointer' : 'default',
                        '&:hover .bar-col': {
                          opacity: 0.85,
                        },
                      }}
                    >
                      <Box
                        className="bar-col"
                        sx={{
                          width: '100%',
                          height: `${totalPct}%`,
                          minHeight: total > 0 ? 3 : 0,
                          borderTopLeftRadius: 3,
                          borderTopRightRadius: 3,
                          overflow: 'hidden',
                          display: 'flex',
                          flexDirection: 'column',
                          transition: 'height 180ms ease, opacity 120ms ease',
                        }}
                      >
                        {upPct > 0 && (
                          <Box sx={{ height: `${upPct}%`, bgcolor: upColor, width: '100%' }} />
                        )}
                        {downPct > 0 && (
                          <Box sx={{ height: `${downPct}%`, bgcolor: downColor, width: '100%' }} />
                        )}
                      </Box>
                    </Box>
                  </Tooltip>
                )
              })}
            </Box>

            <Box
              sx={{
                display: 'flex',
                gap: series.length > 20 ? '3px' : '6px',
                px: 0.5,
                pt: 0.5,
              }}
            >
              {series.map((point, idx) => {
                const show = idx % stepLabelEvery === 0 || idx === series.length - 1
                return (
                  <Box key={point.label} sx={{ flex: 1, textAlign: 'center', minWidth: 0 }}>
                    {show && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ fontSize: 10, whiteSpace: 'nowrap' }}
                      >
                        {period === 'day' ? point.label : point.label.slice(8)}
                      </Typography>
                    )}
                  </Box>
                )
              })}
            </Box>
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
