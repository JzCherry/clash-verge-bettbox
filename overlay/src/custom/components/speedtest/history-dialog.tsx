import {
  CloseRounded,
  CloudSyncOutlined,
  DeleteOutlineOutlined,
  DevicesOutlined,
} from '@mui/icons-material'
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
  FormControl,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  type PacketLossRecord,
  type SpeedTestRecord,
  clearPacketLossHistory,
  clearSpeedTestHistory,
  deletePacketLossHistory,
  deleteSpeedTestHistory,
  fetchPacketLossHistory,
  fetchSpeedTestHistory,
  triggerSpeedTestSync,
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

  const [tab, setTab] = useState<'speed' | 'loss'>('speed')
  const [speedRecords, setSpeedRecords] = useState<SpeedTestRecord[]>([])
  const [lossRecords, setLossRecords] = useState<PacketLossRecord[]>([])
  const [deviceFilter, setDeviceFilter] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const loadAll = useCallback(async () => {
    const [stRes, plRes] = await Promise.all([fetchSpeedTestHistory(), fetchPacketLossHistory()])
    setSpeedRecords(stRes.records ?? [])
    setLossRecords(plRes.records ?? [])
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([fetchSpeedTestHistory(), fetchPacketLossHistory()])
      .then(([stRes, plRes]) => {
        if (!active) return
        setSpeedRecords(stRes.records ?? [])
        setLossRecords(plRes.records ?? [])
      })
      .catch((err) => {
        if (active) {
          setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const devices = useMemo(() => {
    const set = new Set<string>()
    for (const r of speedRecords) if (r.device) set.add(r.device)
    for (const r of lossRecords) if (r.device) set.add(r.device)
    return Array.from(set).sort()
  }, [speedRecords, lossRecords])

  const filteredSpeed = useMemo(
    () => (deviceFilter ? speedRecords.filter((r) => r.device === deviceFilter) : speedRecords),
    [speedRecords, deviceFilter],
  )
  const filteredLoss = useMemo(
    () => (deviceFilter ? lossRecords.filter((r) => r.device === deviceFilter) : lossRecords),
    [lossRecords, deviceFilter],
  )

  const activeCount = tab === 'speed' ? filteredSpeed.length : filteredLoss.length

  const handleSync = async () => {
    setSyncing(true)
    setNotice(null)
    try {
      const res = await triggerSpeedTestSync()
      if (res.ok) {
        await loadAll()
        const text = msg.speedtest.syncSuccessFmt
          .replace('{st}', String(res.speedtest_count))
          .replace('{pl}', String(res.packetloss_count))
          .replace('{mon}', String(res.monitor_count))
        setNotice({ kind: 'success', text })
      } else {
        setNotice({ kind: 'error', text: res.error || 'Sync failed' })
      }
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSyncing(false)
    }
  }

  const handleDeleteSpeed = async (rec: SpeedTestRecord) => {
    setNotice(null)
    try {
      const res = await deleteSpeedTestHistory(rec.time, rec.id)
      setSpeedRecords(res.records ?? [])
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleDeleteLoss = async (rec: PacketLossRecord) => {
    setNotice(null)
    try {
      const res = await deletePacketLossHistory(rec.time, rec.id)
      setLossRecords(res.records ?? [])
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleClear = async () => {
    setNotice(null)
    try {
      if (tab === 'speed') {
        await clearSpeedTestHistory()
        setSpeedRecords([])
      } else {
        await clearPacketLossHistory()
        setLossRecords([])
      }
      setConfirmClear(false)
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const formatProxyLabel = (proxy: string, chains?: string[]) => {
    const leaf = chains && chains.length > 0 ? chains[chains.length - 1] : ''
    return (
      proxy ||
      (leaf ? `${msg.speedtest.outboundDefaultSelectedFmt} · ${leaf}` : msg.speedtest.outboundDefault)
    )
  }

  return (
    <>
      <DialogTitle sx={{ py: 1.5, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
              {msg.speedtest.historyTitle}
            </Typography>
            {activeCount > 0 && (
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
                {activeCount}
              </Box>
            )}
          </Stack>

          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            <Tooltip title={msg.speedtest.syncNow} arrow>
              <span>
                <IconButton
                  size="small"
                  color="primary"
                  disabled={syncing}
                  onClick={() => void handleSync()}
                >
                  {syncing ? <CircularProgress size={16} /> : <CloudSyncOutlined fontSize="small" />}
                </IconButton>
              </span>
            </Tooltip>
            {activeCount > 0 && (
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

      <Box sx={{ px: 2.5, borderBottom: 1, borderColor: 'divider' }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Tabs
            value={tab}
            onChange={(_e, v: 'speed' | 'loss') => setTab(v)}
            sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, py: 0.5, fontSize: 13 } }}
          >
            <Tab value="speed" label={`${msg.speedtest.historyTabSpeed} (${filteredSpeed.length})`} />
            <Tab value="loss" label={`${msg.speedtest.historyTabLoss} (${filteredLoss.length})`} />
          </Tabs>

          {devices.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 120 }}>
              <Select
                displayEmpty
                value={deviceFilter}
                onChange={(e) => setDeviceFilter(e.target.value)}
                sx={{ height: 28, fontSize: 12 }}
              >
                <MenuItem value="" sx={{ fontSize: 12 }}>
                  {msg.speedtest.syncAllDevices}
                </MenuItem>
                {devices.map((d) => (
                  <MenuItem key={d} value={d} sx={{ fontSize: 12 }}>
                    {d}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        </Stack>
      </Box>

      <DialogContent sx={{ maxHeight: 480, py: 2 }}>
        {notice && (
          <Alert severity={notice.kind} sx={{ mb: 1.5 }} onClose={() => setNotice(null)}>
            {notice.text}
          </Alert>
        )}

        {loading ? (
          <Stack sx={{ py: 5, alignItems: 'center', justifyContent: 'center' }}>
            <CircularProgress size={24} />
          </Stack>
        ) : tab === 'speed' ? (
          filteredSpeed.length === 0 ? (
            <Box sx={{ py: 5, textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {msg.speedtest.historyEmpty}
              </Typography>
            </Box>
          ) : (
            <Stack spacing={1.25}>
              {filteredSpeed.map((rec) => {
                const dt = new Date(rec.time).toLocaleString()
                const proxyLabel = formatProxyLabel(rec.proxy, rec.result.outbound?.chains)
                const downPeak = rec.result['download-peak'] ?? 0
                const upPeak = rec.result['upload-peak'] ?? 0

                return (
                  <Box
                    key={rec.id || `${rec.device}-${rec.time}`}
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
                        {rec.device && (
                          <Chip
                            size="small"
                            icon={<DevicesOutlined sx={{ fontSize: '12px !important' }} />}
                            label={rec.device}
                            variant="outlined"
                            sx={{ height: 19, fontSize: 10, flexShrink: 0 }}
                          />
                        )}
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
                        onClick={() => void handleDeleteSpeed(rec)}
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
                        <Typography variant="body2" color="primary.main" noWrap sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {formatSpeedFull(rec.result.download)}
                        </Typography>
                        {downPeak > 0 && (
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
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
                        <Typography variant="body2" color="secondary.main" noWrap sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {rec.result.upload > 0 ? formatSpeedFull(rec.result.upload) : '-'}
                        </Typography>
                        {upPeak > 0 && (
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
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
                        <Typography variant="body2" noWrap sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {rec.result.latency > 0 ? `${Math.round(rec.result.latency)} ms` : '-'}
                        </Typography>
                        {(rec.result.jitter > 0 || (rec.result['packet-loss-sent'] ?? 0) > 0) && (
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
                            {rec.result.jitter > 0 ? `±${Math.round(rec.result.jitter)} ms` : ''}
                            {rec.result.jitter > 0 && (rec.result['packet-loss-sent'] ?? 0) > 0 ? ' · ' : ''}
                            {(rec.result['packet-loss-sent'] ?? 0) > 0
                              ? `${(rec.result['packet-loss'] ?? 0).toFixed(1)}%`
                              : ''}
                          </Typography>
                        )}
                      </Box>
                    </Box>

                    <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {dt}
                      </Typography>
                      {rec.result['exit-ip'] && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {rec.result['exit-ip']}
                        </Typography>
                      )}
                    </Stack>
                  </Box>
                )
              })}
            </Stack>
          )
        ) : filteredLoss.length === 0 ? (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {msg.speedtest.historyLossEmpty}
            </Typography>
          </Box>
        ) : (
          <Stack spacing={1.25}>
            {filteredLoss.map((rec) => {
              const dt = new Date(rec.time).toLocaleString()
              const r = rec.result
              const proxyLabel = formatProxyLabel(rec.proxy, r.outbound?.chains)
              const lossCol =
                r.loss_rate === 0 ? 'success.main' : r.loss_rate <= 2 ? 'warning.main' : 'error.main'

              return (
                <Box
                  key={rec.id || `${rec.device}-${rec.time}`}
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    border: 1,
                    borderColor: 'divider',
                    bgcolor: 'background.paper',
                  }}
                >
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
                      <Typography variant="body2" noWrap sx={{ fontWeight: 600, minWidth: 0 }}>
                        {proxyLabel}
                      </Typography>
                      {rec.device && (
                        <Chip
                          size="small"
                          icon={<DevicesOutlined sx={{ fontSize: '12px !important' }} />}
                          label={rec.device}
                          variant="outlined"
                          sx={{ height: 19, fontSize: 10, flexShrink: 0 }}
                        />
                      )}
                      <Chip
                        size="small"
                        color={r.mode === 'udp' ? 'info' : 'warning'}
                        variant="outlined"
                        label={r.mode === 'udp' ? 'UDP' : 'HTTP'}
                        sx={{ height: 18, fontSize: 10, flexShrink: 0 }}
                      />
                    </Stack>

                    <IconButton size="small" onClick={() => void handleDeleteLoss(rec)}>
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
                    <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03) }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.plLossRate}
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, color: lossCol, fontVariantNumeric: 'tabular-nums' }}>
                        {r.loss_rate.toFixed(1)}%
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
                        {r.received}/{r.sent} · -{r.lost}
                      </Typography>
                    </Box>

                    <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03) }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.plAvgRtt}
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {r.avg_rtt > 0 ? `${Math.round(r.avg_rtt)} ms` : '-'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
                        P95 {r.p95_rtt > 0 ? `${Math.round(r.p95_rtt)} ms` : '-'}
                      </Typography>
                    </Box>

                    <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03) }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                        {msg.speedtest.plJitter}
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {r.jitter > 0 ? `${Math.round(r.jitter)} ms` : '-'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
                        {r.out_of_order > 0 ? `OOO ${r.out_of_order}` : '-'}
                      </Typography>
                    </Box>
                  </Box>

                  <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {dt}
                    </Typography>
                    {r.target && (
                      <Typography variant="caption" color="text.secondary" noWrap>
                        {r.target}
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
