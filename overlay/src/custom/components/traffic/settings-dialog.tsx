import { CloseRounded, DeleteOutlineOutlined, SaveOutlined } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'

import {
  type TrafficSettings,
  type TrafficStorageStatus,
  clearTrafficStats,
  fetchTrafficSettings,
  flushTrafficStats,
  updateTrafficSettings,
} from '@/custom/api/traffic'
import { useCustomMessages } from '@/custom/i18n'

import { formatBytes } from './format'

interface SettingsDialogProps {
  open: boolean
  onClose: () => void
  onUpdated: () => void
}

const RETENTION_OPTIONS = [30, 90, 180, 365, 0]

const TrafficSettingsDialogBody = ({
  onClose,
  onUpdated,
}: {
  onClose: () => void
  onUpdated: () => void
}) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [settings, setSettings] = useState<TrafficSettings>({
    enable: true,
    detail: true,
    retention_days: 90,
  })
  const [storage, setStorage] = useState<TrafficStorageStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    let active = true
    void fetchTrafficSettings()
      .then((res) => {
        if (!active) return
        setSettings(res.settings)
        setStorage(res.storage)
      })
      .catch((err) => {
        if (active) setNotice(err instanceof Error ? err.message : String(err))
      })
    return () => {
      active = false
    }
  }, [])

  const save = async (next: TrafficSettings) => {
    setSettings(next)
    setBusy(true)
    try {
      const res = await updateTrafficSettings(next)
      setSettings(res.settings)
      setStorage(res.storage)
      onUpdated()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleFlush = async () => {
    setBusy(true)
    try {
      const res = await flushTrafficStats()
      setStorage(res.storage)
      setNotice(msg.traffic.flushDone)
      onUpdated()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleClear = async () => {
    setBusy(true)
    try {
      const res = await clearTrafficStats()
      setStorage(res.storage)
      setConfirmClear(false)
      onUpdated()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
            {msg.traffic.settingsTitle}
          </Typography>
          <IconButton size="small" onClick={onClose} aria-label={msg.traffic.close}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        <Stack spacing={1.75}>
          {notice && <Alert severity="info">{notice}</Alert>}

          <Stack
            direction="row"
            spacing={1.5}
            sx={{
              px: 1.5,
              py: 1.25,
              borderRadius: 1.75,
              border: 1,
              borderColor: 'divider',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {msg.traffic.enableStats}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {msg.traffic.enableStatsDesc}
              </Typography>
            </Box>
            <Switch
              checked={settings.enable}
              disabled={busy}
              onChange={(e) => void save({ ...settings, enable: e.target.checked })}
            />
          </Stack>

          <Stack
            direction="row"
            spacing={1.5}
            sx={{
              px: 1.5,
              py: 1.25,
              borderRadius: 1.75,
              border: 1,
              borderColor: 'divider',
              alignItems: 'center',
              justifyContent: 'space-between',
              opacity: settings.enable ? 1 : 0.65,
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {msg.traffic.enableDetail}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {msg.traffic.enableDetailDesc}
              </Typography>
            </Box>
            <Switch
              checked={settings.detail}
              disabled={busy || !settings.enable}
              onChange={(e) => void save({ ...settings, detail: e.target.checked })}
            />
          </Stack>

          <FormControl
            size="small"
            fullWidth
            sx={{
              '& .MuiOutlinedInput-root': {
                borderRadius: 1.75,
              },
            }}
          >
            <InputLabel id="traffic-retention-label">{msg.traffic.retentionLabel}</InputLabel>
            <Select
              labelId="traffic-retention-label"
              label={msg.traffic.retentionLabel}
              value={settings.retention_days}
              disabled={busy}
              onChange={(e) =>
                void save({ ...settings, retention_days: Number(e.target.value) })
              }
            >
              {RETENTION_OPTIONS.map((days) => (
                <MenuItem key={days} value={days}>
                  {days === 0
                    ? msg.traffic.retentionPermanent
                    : `${days} ${msg.traffic.retentionDaysFmt}`}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <Divider />

          {storage && (
            <Box
              sx={{
                px: 1.5,
                py: 1.25,
                borderRadius: 1.75,
                border: 1,
                borderColor: 'divider',
                bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
              }}
            >
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {msg.traffic.storageDays}: <strong>{storage.days_count}</strong> ·{' '}
                    {msg.traffic.storageSize}: <strong>{formatBytes(storage.total_bytes)}</strong>
                  </Typography>
                  <Chip
                    size="small"
                    color={storage.ws_connected ? 'success' : 'warning'}
                    variant="outlined"
                    label={
                      storage.ws_connected ? msg.traffic.wsConnected : msg.traffic.wsDisconnected
                    }
                  />
                </Stack>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ wordBreak: 'break-all', display: 'block' }}
                >
                  {msg.traffic.storageDir}: {storage.dir}
                </Typography>
              </Stack>
            </Box>
          )}

          <Stack direction="row" spacing={1.5} sx={{ pt: 0.25 }}>
            <Button
              variant="outlined"
              startIcon={<SaveOutlined />}
              disabled={busy}
              onClick={() => void handleFlush()}
            >
              {msg.traffic.flushNow}
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<DeleteOutlineOutlined />}
              disabled={busy}
              onClick={() => setConfirmClear(true)}
            >
              {msg.traffic.clearAll}
            </Button>
          </Stack>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{msg.traffic.close}</Button>
      </DialogActions>

      <Dialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        <DialogTitle>{msg.traffic.clearConfirmTitle}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {msg.traffic.clearConfirmDesc}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setConfirmClear(false)}>{msg.traffic.cancel}</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => void handleClear()}>
            {msg.traffic.confirm}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

export const TrafficSettingsDialog = ({ open, onClose, onUpdated }: SettingsDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="sm"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && <TrafficSettingsDialogBody onClose={onClose} onUpdated={onUpdated} />}
  </Dialog>
)
