import { CloseRounded } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Typography,
  useTheme,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useEffect, useState } from 'react'

import { type TrafficStatsResult, fetchTrafficStats } from '@/custom/api/traffic'
import { DomainIcon } from '@/custom/components/traffic/entity-icon'
import { useCustomMessages } from '@/custom/i18n'

import { type TrafficPeriod, formatBytes } from './format'
import { TrendChart } from './trend-chart'

interface HostDetailDialogProps {
  host: string | null
  start: string
  end: string
  period: TrafficPeriod
  onClose: () => void
}

const HostDetailDialogBody = ({
  host,
  start,
  end,
  period,
  onClose,
}: {
  host: string
  start: string
  end: string
  period: TrafficPeriod
  onClose: () => void
}) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()
  const barTrackColor =
    isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.05)'

  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<TrafficStatsResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void fetchTrafficStats({ start, end, host })
      .then((res) => {
        if (active) setDetail(res)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [host, start, end])

  const hostEntry = detail?.hosts?.[0]
  const subs = hostEntry?.subs ?? []
  const maxSub = subs.reduce((acc, s) => Math.max(acc, s.up + s.down), 1)

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', minWidth: 0 }}>
            <DomainIcon domain={host} size={26} />
            <Typography
              variant="h6"
              component="span"
              noWrap
              sx={{ fontWeight: 600, fontSize: '1.05rem', minWidth: 0 }}
            >
              {msg.traffic.hostDetailTitle}: {host}
            </Typography>
          </Stack>
          <IconButton size="small" onClick={onClose} aria-label={msg.traffic.close}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        {loading ? (
          <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
            <CircularProgress size={28} />
          </Box>
        ) : error ? (
          <Alert severity="error">{error}</Alert>
        ) : detail ? (
          <Stack spacing={2}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 1.25,
              }}
            >
              <StatBox label={msg.traffic.total} value={formatBytes(detail.up + detail.down)} />
              <StatBox label={msg.traffic.upload} value={formatBytes(detail.up)} />
              <StatBox label={msg.traffic.download} value={formatBytes(detail.down)} />
            </Box>

            {period !== 'day' && detail.series.length > 0 && (
              <TrendChart series={detail.series} period={period} />
            )}

            <Divider />

            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {msg.traffic.subdomains} ({subs.length})
            </Typography>

            {subs.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {msg.traffic.noSubdomains}
              </Typography>
            ) : (
              <Stack spacing={1.25}>
                {subs.map((sub) => {
                  const total = sub.up + sub.down
                  const pct = Math.min(100, Math.max(2, Math.round((total / maxSub) * 100)))
                  return (
                    <Box key={sub.name}>
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ justifyContent: 'space-between', mb: 0.75 }}
                      >
                        <Typography
                          variant="body2"
                          sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        >
                          {sub.name}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
                        >
                          {formatBytes(total)} (↑{formatBytes(sub.up)} ↓{formatBytes(sub.down)})
                        </Typography>
                      </Stack>
                      <Box
                        sx={{
                          width: '100%',
                          height: 4,
                          borderRadius: 2,
                          bgcolor: barTrackColor,
                          overflow: 'hidden',
                        }}
                      >
                        <Box
                          sx={{
                            width: `${pct}%`,
                            height: '100%',
                            borderRadius: 2,
                            bgcolor: alpha(theme.palette.primary.main, 0.55),
                            transition: 'width 200ms ease',
                          }}
                        />
                      </Box>
                    </Box>
                  )
                })}
              </Stack>
            )}
          </Stack>
        ) : null}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{msg.traffic.close}</Button>
      </DialogActions>
    </>
  )
}

export const HostDetailDialog = ({
  host,
  start,
  end,
  period,
  onClose,
}: HostDetailDialogProps) => (
  <Dialog
    open={Boolean(host)}
    onClose={onClose}
    maxWidth="sm"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {host && (
      <HostDetailDialogBody
        key={`${host}-${start}-${end}`}
        host={host}
        start={start}
        end={end}
        period={period}
        onClose={onClose}
      />
    )}
  </Dialog>
)

const StatBox = ({ label, value }: { label: string; value: string }) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  return (
    <Box
      sx={{
        textAlign: 'center',
        borderRadius: 1.75,
        border: 1,
        borderColor: 'divider',
        py: 1.25,
        px: 1,
        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {label}
      </Typography>
      <Typography variant="subtitle1" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </Typography>
    </Box>
  )
}
