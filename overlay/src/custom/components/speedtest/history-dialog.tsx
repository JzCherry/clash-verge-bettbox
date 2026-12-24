import { CloseRounded, DeleteOutlineOutlined } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'

import {
  type SpeedTestRecord,
  clearSpeedTestHistory,
  deleteSpeedTestHistory,
  fetchSpeedTestHistory,
} from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

import { formatSpeedFull } from './format'

interface HistoryDialogProps {
  open: boolean
  onClose: () => void
}

const SpeedTestHistoryDialogBody = ({ onClose }: { onClose: () => void }) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [records, setRecords] = useState<SpeedTestRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [confirmClear, setConfirmClear] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void fetchSpeedTestHistory()
      .then((res) => {
        if (active) setRecords(res.records ?? [])
      })
      .catch((err) => {
        if (active) {
          setRecords([])
          setError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleDelete = async (time: number) => {
    setError(null)
    try {
      const res = await deleteSpeedTestHistory(time)
      setRecords(res.records ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleClear = async () => {
    setError(null)
    try {
      await clearSpeedTestHistory()
      setRecords([])
      setConfirmClear(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
              {msg.speedtest.historyTitle}
            </Typography>
            {records.length > 0 && (
              <Box
                component="span"
                sx={{
                  px: 1,
                  py: 0.2,
                  borderRadius: 99,
                  fontSize: 11.5,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  bgcolor: alpha(theme.palette.primary.main, isDark ? 0.2 : 0.12),
                  color: 'primary.main',
                }}
              >
                {records.length}
              </Box>
            )}
          </Stack>

          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            {records.length > 0 && (
              <Button
                size="small"
                color="error"
                startIcon={<DeleteOutlineOutlined />}
                onClick={() => setConfirmClear(true)}
              >
                {msg.speedtest.clearHistory}
              </Button>
            )}
            <IconButton size="small" onClick={onClose} aria-label={msg.speedtest.close}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </Stack>
      </DialogTitle>

      <DialogContent dividers sx={{ maxHeight: 500, py: 2 }}>
        {error && (
          <Alert severity="error" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}

        {loading ? (
          <Stack sx={{ py: 5, alignItems: 'center', justifyContent: 'center' }}>
            <CircularProgress size={24} />
          </Stack>
        ) : records.length === 0 ? (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {msg.speedtest.historyEmpty}
            </Typography>
          </Box>
        ) : (
          <Stack spacing={1.25}>
            {records.map((rec) => {
              const dt = new Date(rec.time).toLocaleString()
              const chains = rec.result.outbound?.chains
              const leaf = chains && chains.length > 0 ? chains[chains.length - 1] : ''
              const proxyLabel =
                rec.proxy ||
                (leaf
                  ? `${msg.speedtest.outboundDefaultSelectedFmt} · ${leaf}`
                  : msg.speedtest.outboundDefault)
              const downPeak = rec.result['download-peak'] ?? 0
              const upPeak = rec.result['upload-peak'] ?? 0

              return (
                <Box
                  key={rec.time}
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    border: 1,
                    borderColor: 'divider',
                    bgcolor: 'background.paper',
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
                  >
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
                      <Tooltip title={proxyLabel} enterDelay={400} arrow>
                        <Typography variant="body2" noWrap sx={{ fontWeight: 600, minWidth: 0 }}>
                          {proxyLabel}
                        </Typography>
                      </Tooltip>
                      <Chip
                        size="small"
                        label={rec.result.provider}
                        sx={{ height: 18, fontSize: 10, flexShrink: 0 }}
                      />
                      <Chip
                        size="small"
                        variant="outlined"
                        label={rec.result.protocol.toUpperCase()}
                        sx={{ height: 18, fontSize: 10, flexShrink: 0 }}
                      />
                    </Stack>

                    <IconButton
                      size="small"
                      onClick={() => void handleDelete(rec.time)}
                      aria-label={msg.traffic.confirm}
                    >
                      <DeleteOutlineOutlined fontSize="small" />
                    </IconButton>
                  </Stack>

                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: 1,
                      mb: 1,
                    }}
                  >
                    <Box
                      sx={{
                        p: 1,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      }}
                    >
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.download}
                      </Typography>
                      <Typography
                        variant="body2"
                        color="primary.main"
                        noWrap
                        sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatSpeedFull(rec.result.download)}
                      </Typography>
                      {downPeak > 0 && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          noWrap
                          sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                        >
                          {msg.speedtest.peak} {formatSpeedFull(downPeak)}
                        </Typography>
                      )}
                    </Box>

                    <Box
                      sx={{
                        p: 1,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      }}
                    >
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.upload}
                      </Typography>
                      <Typography
                        variant="body2"
                        color="secondary.main"
                        noWrap
                        sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {rec.result.upload > 0 ? formatSpeedFull(rec.result.upload) : '-'}
                      </Typography>
                      {upPeak > 0 && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          noWrap
                          sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                        >
                          {msg.speedtest.peak} {formatSpeedFull(upPeak)}
                        </Typography>
                      )}
                    </Box>

                    <Box
                      sx={{
                        p: 1,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      }}
                    >
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.latency}
                      </Typography>
                      <Typography
                        variant="body2"
                        noWrap
                        sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {rec.result.latency > 0 ? `${Math.round(rec.result.latency)} ms` : '-'}
                      </Typography>
                      {rec.result.jitter > 0 && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          noWrap
                          sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                        >
                          ±{Math.round(rec.result.jitter)} ms
                          {(rec.result['packet-loss-sent'] ?? 0) > 0
                            ? ` · ${(rec.result['packet-loss'] ?? 0).toFixed(1)}%`
                            : ''}
                        </Typography>
                      )}
                      {rec.result.jitter <= 0 && (rec.result['packet-loss-sent'] ?? 0) > 0 && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          noWrap
                          sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                        >
                          {msg.speedtest.packetLoss} {(rec.result['packet-loss'] ?? 0).toFixed(1)}%
                        </Typography>
                      )}
                    </Box>
                  </Box>

                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ justifyContent: 'space-between', alignItems: 'center' }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {dt}
                    </Typography>
                    {rec.result['exit-ip'] && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {rec.result['exit-ip']}
                      </Typography>
                    )}
                  </Stack>
                </Box>
              )
            })}
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{msg.speedtest.close}</Button>
      </DialogActions>

      <Dialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        <DialogTitle>{msg.speedtest.clearHistory}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {msg.speedtest.clearHistoryConfirm}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setConfirmClear(false)}>{msg.speedtest.cancel}</Button>
          <Button color="error" variant="contained" onClick={() => void handleClear()}>
            {msg.speedtest.confirm}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

export const SpeedTestHistoryDialog = ({ open, onClose }: HistoryDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="sm"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && <SpeedTestHistoryDialogBody onClose={onClose} />}
  </Dialog>
)
