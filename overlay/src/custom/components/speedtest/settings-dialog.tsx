import {
  CheckCircleOutlined,
  CloseRounded,
  CloudSyncOutlined,
  RefreshOutlined,
  SearchOutlined,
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
  Divider,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { useEffect, useState } from 'react'

import {
  type SpeedTestProtocol,
  type SpeedTestProvider,
  type SpeedTestSettings,
  type SpeedtestNetServer,
  type SyncStatus,
  fetchSpeedTestServers,
  fetchSpeedTestSyncStatus,
  triggerSpeedTestSync,
} from '@/custom/api/speedtest'
import { FlagEmoji } from '@/custom/components/flag-icon'
import { useCustomMessages } from '@/custom/i18n'

interface SpeedTestSettingsDialogProps {
  open: boolean
  settings: SpeedTestSettings
  proxy: string
  onSave: (next: SpeedTestSettings) => Promise<void>
  onClose: () => void
}

const DURATIONS = [5, 10, 15, 20]

export const SpeedTestSettingsDialog = ({
  open,
  settings,
  proxy,
  onSave,
  onClose,
}: SpeedTestSettingsDialogProps) => {
  const msg = useCustomMessages()
  const [search, setSearch] = useState('')
  const [servers, setServers] = useState<SpeedtestNetServer[]>([])
  const [loadingServers, setLoadingServers] = useState(false)
  const [serverErr, setServerErr] = useState<string | null>(null)
  const [deviceDraft, setDeviceDraft] = useState(settings.device_name ?? '')
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setDeviceDraft(settings.device_name ?? '')
    setSyncMsg(null)
    let active = true
    void fetchSpeedTestSyncStatus()
      .then((res) => {
        if (active) setSyncStatus(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [open, settings.device_name])

  const handleSaveDeviceName = async () => {
    await onSave({ ...settings, device_name: deviceDraft.trim() })
    const res = await fetchSpeedTestSyncStatus().catch(() => null)
    if (res) setSyncStatus(res)
  }

  const handleSyncNow = async () => {
    setSyncing(true)
    setSyncMsg(null)
    try {
      const res = await triggerSpeedTestSync()
      if (res.ok) {
        const text = msg.speedtest.syncSuccessFmt
          .replace('{st}', String(res.speedtest_count))
          .replace('{pl}', String(res.packetloss_count))
          .replace('{mon}', String(res.monitor_count))
        setSyncMsg({ kind: 'success', text })
      } else {
        setSyncMsg({ kind: 'error', text: res.error || 'Sync failed' })
      }
      const status = await fetchSpeedTestSyncStatus().catch(() => null)
      if (status) setSyncStatus(status)
    } catch (err) {
      setSyncMsg({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSyncing(false)
    }
  }

  const refreshServers = async () => {
    setLoadingServers(true)
    setServerErr(null)
    try {
      const res = await fetchSpeedTestServers(proxy, search)
      setServers(res.servers ?? [])
      if (!res.ok && res.error) {
        setServerErr(res.error)
      }
    } catch (err) {
      setServerErr(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingServers(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
    >
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
            {msg.speedtest.settingsTitle}
          </Typography>
          <IconButton size="small" onClick={onClose} aria-label={msg.speedtest.close}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ py: 2 }}>
        <Stack spacing={2.25}>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
              {msg.speedtest.providerLabel}
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              fullWidth
              value={settings.provider}
              onChange={(_e, val: SpeedTestProvider | null) => {
                if (val) void onSave({ ...settings, provider: val })
              }}
            >
              <ToggleButton value="apple">Apple</ToggleButton>
              <ToggleButton value="cloudflare">Cloudflare</ToggleButton>
              <ToggleButton value="speedtest">Speedtest (Ookla)</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
              {msg.speedtest.protocolLabel}
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              fullWidth
              value={settings.protocol}
              onChange={(_e, val: SpeedTestProtocol | null) => {
                if (val) void onSave({ ...settings, protocol: val })
              }}
            >
              <ToggleButton value="h2">HTTP/2</ToggleButton>
              <ToggleButton value="h3">HTTP/3 (QUIC)</ToggleButton>
              <ToggleButton value="h1">HTTP/1.1</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
              {msg.speedtest.durationLabel}
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              fullWidth
              value={settings.duration}
              onChange={(_e, val: number | null) => {
                if (val) void onSave({ ...settings, duration: val })
              }}
            >
              {DURATIONS.map((sec) => (
                <ToggleButton key={sec} value={sec}>
                  {sec} {msg.speedtest.secondsFmt}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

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
                {msg.speedtest.multiThread}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {msg.speedtest.multiThreadDesc}
              </Typography>
            </Box>
            <Switch
              checked={settings.multi_thread}
              onChange={(e) => void onSave({ ...settings, multi_thread: e.target.checked })}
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
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {msg.speedtest.packetLossSetting}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {msg.speedtest.packetLossSettingDesc}
              </Typography>
            </Box>
            <Switch
              checked={settings.packet_loss ?? true}
              onChange={(e) => void onSave({ ...settings, packet_loss: e.target.checked })}
            />
          </Stack>

          <Divider />

          <Stack spacing={1.25}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {msg.speedtest.deviceNameLabel}
            </Typography>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                fullWidth
                value={deviceDraft}
                onChange={(e) => setDeviceDraft(e.target.value)}
                onBlur={() => {
                  if (deviceDraft.trim() !== (settings.device_name ?? '').trim()) {
                    void handleSaveDeviceName()
                  }
                }}
                placeholder={syncStatus?.hostname || msg.speedtest.deviceNamePlaceholder}
                sx={{ '& .MuiOutlinedInput-root': { borderRadius: 1.75 } }}
              />
              <Button
                variant="outlined"
                size="small"
                onClick={() => void handleSaveDeviceName()}
                sx={{ flexShrink: 0, px: 2 }}
              >
                {msg.speedtest.deviceNameSave}
              </Button>
            </Stack>
          </Stack>

          <Stack spacing={1.25}>
            <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <CloudSyncOutlined fontSize="small" color="primary" />
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {msg.speedtest.syncTitle}
                </Typography>
              </Stack>
              <Button
                size="small"
                variant="outlined"
                startIcon={syncing ? <CircularProgress size={14} /> : <CloudSyncOutlined />}
                disabled={syncing || !syncStatus?.configured}
                onClick={() => void handleSyncNow()}
              >
                {syncing ? msg.speedtest.syncing : msg.speedtest.syncNow}
              </Button>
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
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {msg.speedtest.syncAutoLabel}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {msg.speedtest.syncAutoDesc}
                </Typography>
              </Box>
              <Switch
                checked={settings.auto_sync ?? false}
                disabled={!syncStatus?.configured}
                onChange={(e) => void onSave({ ...settings, auto_sync: e.target.checked })}
              />
            </Stack>

            {syncStatus && (
              <Typography
                variant="caption"
                color={syncStatus.configured ? 'text.secondary' : 'warning.main'}
              >
                {syncStatus.configured
                  ? `${msg.speedtest.syncConfigured}${syncStatus.url_preview ? ` (${syncStatus.url_preview})` : ''}${
                      syncStatus.last_sync_time > 0
                        ? ` · ${msg.speedtest.syncLastTime}: ${new Date(syncStatus.last_sync_time).toLocaleString()}`
                        : ''
                    }`
                  : msg.speedtest.syncUnconfigured}
              </Typography>
            )}

            {syncMsg && <Alert severity={syncMsg.kind}>{syncMsg.text}</Alert>}
          </Stack>

          {settings.provider === 'speedtest' && (
            <>
              <Divider />
              <Stack spacing={1.25}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {msg.speedtest.serverSelectTitle}
                  </Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={
                      loadingServers ? <CircularProgress size={14} /> : <RefreshOutlined />
                    }
                    disabled={loadingServers}
                    onClick={() => void refreshServers()}
                  >
                    {msg.speedtest.serverRefresh}
                  </Button>
                </Stack>

                <TextField
                  size="small"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={msg.speedtest.serverSearchPlaceholder}
                  sx={{
                    '& .MuiOutlinedInput-root': {
                      borderRadius: 1.75,
                    },
                  }}
                  slotProps={{
                    input: {
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchOutlined fontSize="small" color="action" />
                        </InputAdornment>
                      ),
                      endAdornment: search ? (
                        <InputAdornment position="end">
                          <IconButton
                            size="small"
                            onClick={() => setSearch('')}
                            edge="end"
                            aria-label={msg.connectivity.batchClearAll}
                          >
                            <CloseRounded sx={{ fontSize: 16 }} />
                          </IconButton>
                        </InputAdornment>
                      ) : null,
                    },
                  }}
                />

                {serverErr && <Alert severity="warning">{serverErr}</Alert>}

                <List
                  dense
                  disablePadding
                  sx={{
                    maxHeight: 210,
                    overflow: 'auto',
                    border: 1,
                    borderColor: 'divider',
                    borderRadius: 1.75,
                  }}
                >
                  <ListItemButton
                    selected={!settings.server}
                    onClick={() => void onSave({ ...settings, server: null })}
                  >
                    <ListItemText primary={msg.speedtest.serverAuto} />
                    {!settings.server && <CheckCircleOutlined fontSize="small" color="primary" />}
                  </ListItemButton>

                  {servers.map((srv) => {
                    const isSelected = settings.server?.host === srv.host
                    return (
                      <ListItemButton
                        key={srv.host}
                        selected={isSelected}
                        onClick={() => void onSave({ ...settings, server: srv })}
                      >
                        <ListItemText
                          primary={
                            <>
                              {srv.cc ? <><FlagEmoji code={srv.cc} />{' '}</> : null}
                              {srv.name || srv.host}
                            </>
                          }
                          secondary={srv.sponsor}
                        />
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                          {srv.latency > 0 && (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`${Math.round(srv.latency)} ms`}
                              sx={{ height: 20, fontSize: 11 }}
                            />
                          )}
                          {isSelected && <CheckCircleOutlined fontSize="small" color="primary" />}
                        </Stack>
                      </ListItemButton>
                    )
                  })}
                </List>
              </Stack>
            </>
          )}

          <Typography variant="caption" color="text.secondary">
            {msg.speedtest.credit}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{msg.speedtest.close}</Button>
      </DialogActions>
    </Dialog>
  )
}
