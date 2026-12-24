import {
  HistoryOutlined,
  PlayArrowRounded,
  RouteOutlined,
  SettingsOutlined,
  StopRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BasePage } from '@/components/base'
import {
  type OutboundsSnapshot,
  type SpeedTestSettings,
  type SpeedTestState,
  cancelSpeedTest,
  fetchOutbounds,
  fetchSpeedTestSettings,
  fetchSpeedTestStatus,
  startSpeedTest,
  subscribeSpeedTestStream,
  updateSpeedTestSettings,
} from '@/custom/api/speedtest'
import { flagFontFamily } from '@/custom/components/flag-icon'
import { formatServerLabel, formatSpeedFull } from '@/custom/components/speedtest/format'
import { SpeedGauge } from '@/custom/components/speedtest/gauge'
import { SpeedTestHistoryDialog } from '@/custom/components/speedtest/history-dialog'
import { LiveChart, type SpeedPoint } from '@/custom/components/speedtest/live-chart'
import { OutboundPickerDialog } from '@/custom/components/speedtest/outbound-picker'
import { PacketLossCard } from '@/custom/components/speedtest/packet-loss-card'
import { PacketLossMonitorCard } from '@/custom/components/speedtest/packet-loss-monitor-card'
import { SpeedTestSettingsDialog } from '@/custom/components/speedtest/settings-dialog'
import { formatBytes } from '@/custom/components/traffic/format'
import { useCustomMessages } from '@/custom/i18n'

const DEFAULT_SETTINGS: SpeedTestSettings = {
  provider: 'apple',
  protocol: 'h2',
  duration: 10,
  multi_thread: true,
  packet_loss: true,
  'use-system-dns': false,
}

const DEFAULT_STATE: SpeedTestState = {
  run_id: 0,
  running: false,
  provider: 'apple',
  protocol: 'h2',
  fallback: false,
  'exit-ip': '',
  streams: 8,
  duration: 10,
  phase: 'done',
  progress: 0,
  speed: 0,
  direct: false,
  latency: 0,
  jitter: 0,
  download: 0,
  upload: 0,
  'download-peak': 0,
  'upload-peak': 0,
  'download-latency': 0,
  'upload-latency': 0,
  rpm: 0,
  bytes: 0,
  error: '',
}

function providerDisplay(provider: string): string {
  switch (provider) {
    case 'cloudflare':
      return 'Cloudflare'
    case 'speedtest':
      return 'Speedtest'
    default:
      return 'Apple'
  }
}

export const SpeedTestPage = () => {
  const msg = useCustomMessages()

  const [settings, setSettings] = useState<SpeedTestSettings>(DEFAULT_SETTINGS)
  const [selectedProxy, setSelectedProxy] = useState('')
  const [outbounds, setOutbounds] = useState<OutboundsSnapshot | null>(null)
  const [state, setState] = useState<SpeedTestState>(DEFAULT_STATE)
  const [downloadCurve, setDownloadCurve] = useState<SpeedPoint[]>([])
  const [uploadCurve, setUploadCurve] = useState<SpeedPoint[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [requestErr, setRequestErr] = useState<string | null>(null)

  const lastRunIdRef = useRef(0)

  const applyIncomingState = useCallback((next: SpeedTestState) => {
    setState(next)
    if (next.run_id && next.run_id !== lastRunIdRef.current) {
      lastRunIdRef.current = next.run_id
      setDownloadCurve([])
      setUploadCurve([])
    }
    const x = Math.min(1, Math.max(0, next.progress || 0))
    if (next.running && next.phase === 'download' && next.speed > 0) {
      setDownloadCurve((prev) => [...prev.slice(-150), { x, y: next.speed }])
    } else if (next.running && next.phase === 'upload' && next.speed > 0) {
      setUploadCurve((prev) => [...prev.slice(-150), { x, y: next.speed }])
    }
  }, [])

  const refreshOutbounds = useCallback(() => {
    void fetchOutbounds()
      .then((snap) => setOutbounds(snap))
      .catch(() => {})
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([fetchSpeedTestSettings(), fetchSpeedTestStatus(), fetchOutbounds()])
      .then(([cfgRes, statusRes, outboundsRes]) => {
        if (!active) return
        if (cfgRes?.settings) setSettings(cfgRes.settings)
        if (statusRes) applyIncomingState(statusRes)
        if (outboundsRes) setOutbounds(outboundsRes)
      })
      .catch((err) => {
        if (active) setRequestErr(err instanceof Error ? err.message : String(err))
      })

    const unsubscribe = subscribeSpeedTestStream(
      (next) => {
        if (active) applyIncomingState(next)
      },
      () => {
        // SSE 短暂中断不立即报错，保持最后状态
      },
    )

    return () => {
      active = false
      unsubscribe()
    }
  }, [applyIncomingState])

  const handleSaveSettings = async (next: SpeedTestSettings) => {
    setSettings(next)
    try {
      const saved = await updateSpeedTestSettings(next)
      setSettings(saved.settings)
    } catch (err) {
      setRequestErr(err instanceof Error ? err.message : String(err))
    }
  }

  const handleStartOrStop = async () => {
    setRequestErr(null)
    if (state.running) {
      try {
        await cancelSpeedTest()
      } catch (err) {
        setRequestErr(err instanceof Error ? err.message : String(err))
      }
      return
    }
    setDownloadCurve([])
    setUploadCurve([])
    try {
      const res = await startSpeedTest({
        provider: settings.provider,
        proxy: selectedProxy,
        duration: settings.duration,
        protocol: settings.protocol,
        streams: settings.multi_thread ? 8 : 1,
        packet_loss: settings.packet_loss ?? true,
        'use-system-dns': settings['use-system-dns'],
        server: settings.server ?? null,
      })
      applyIncomingState(res.state)
    } catch (err) {
      setRequestErr(err instanceof Error ? err.message : String(err))
    }
  }

  const gaugeBps = useMemo(() => {
    if (state.running) {
      if (state.phase === 'download' || state.phase === 'upload') return state.speed
      return 0
    }
    return state.download > 0 ? state.download : 0
  }, [state])

  const errorBannerText = useMemo(() => {
    if (requestErr) return requestErr
    switch (state.error) {
      case '':
        return null
      case 'rejected':
        return msg.speedtest.errRejected
      case 'blocked':
        return msg.speedtest.errBlocked
      case 'timeout':
        return msg.speedtest.errTimeout
      case 'cancelled':
        return msg.speedtest.errCancelled
      default:
        return msg.speedtest.errUnavailable
    }
  }, [requestErr, state.error, msg])

  const loadedLatencyStr = useMemo(() => {
    const parts: string[] = []
    if (state['download-latency'] > 0) parts.push(`↓${Math.round(state['download-latency'])}`)
    if (state['upload-latency'] > 0) parts.push(`↑${Math.round(state['upload-latency'])}`)
    return parts.length > 0 ? `${parts.join(' ')} ms` : '-'
  }, [state])

  const outboundLabel =
    selectedProxy === ''
      ? outbounds?.default_node
        ? outbounds.default_group
          ? `${outbounds.default_group} · ${outbounds.default_node}`
          : `${msg.speedtest.outboundDefaultSelectedFmt} · ${outbounds.default_node}`
        : msg.speedtest.outboundDefault
      : selectedProxy === 'DIRECT'
        ? msg.speedtest.outboundDirect
        : selectedProxy

  const downloadPeak = useMemo(
    () =>
      Math.max(
        state['download-peak'] ?? 0,
        downloadCurve.reduce((acc, p) => Math.max(acc, p.y), 0),
      ),
    [state, downloadCurve],
  )
  const uploadPeak = useMemo(
    () =>
      Math.max(
        state['upload-peak'] ?? 0,
        uploadCurve.reduce((acc, p) => Math.max(acc, p.y), 0),
      ),
    [state, uploadCurve],
  )

  const serverSubtitle = formatServerLabel(state.server, providerDisplay(state.provider))

  return (
    <BasePage
      title={msg.speedtest.title}
      header={
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
          <Tooltip title={msg.speedtest.historyTitle} arrow>
            <IconButton size="small" color="inherit" onClick={() => setHistoryOpen(true)}>
              <HistoryOutlined />
            </IconButton>
          </Tooltip>
          <Tooltip title={msg.speedtest.settingsTitle} arrow>
            <IconButton size="small" color="inherit" onClick={() => setSettingsOpen(true)}>
              <SettingsOutlined />
            </IconButton>
          </Tooltip>
        </Stack>
      }
    >
      <Stack spacing={2} sx={{ pb: 2 }}>
        {errorBannerText && (
          <Alert severity={state.error === 'cancelled' ? 'info' : 'warning'}>
            {errorBannerText}
            {state.error_detail && !requestErr && state.error !== 'cancelled' && (
              <Typography
                variant="caption"
                sx={{ display: 'block', mt: 0.25, opacity: 0.85, wordBreak: 'break-word' }}
              >
                {state.error_detail}
              </Typography>
            )}
          </Alert>
        )}

        <Card variant="outlined">
          <CardContent sx={{ py: '12px !important' }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip
                  icon={<RouteOutlined fontSize="small" />}
                  label={`${msg.speedtest.outboundLabel}: ${outboundLabel}`}
                  color="primary"
                  variant="outlined"
                  onClick={() => !state.running && setPickerOpen(true)}
                  clickable={!state.running}
                />
                <Chip
                  size="small"
                  label={providerDisplay(settings.provider)}
                  onClick={() => !state.running && setSettingsOpen(true)}
                  clickable={!state.running}
                />
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${(state.running ? state.protocol : settings.protocol).toUpperCase()} · ${settings.duration}${msg.speedtest.secondsFmt} · ${settings.multi_thread ? 8 : 1}${msg.speedtest.threadsFmt}`}
                  onClick={() => !state.running && setSettingsOpen(true)}
                  clickable={!state.running}
                />
                {state.fallback && (
                  <Chip size="small" color="warning" variant="outlined" label={msg.speedtest.fallbackHint} />
                )}
              </Stack>

              <Button
                variant="contained"
                color={state.running ? 'error' : 'primary'}
                startIcon={state.running ? <StopRounded /> : <PlayArrowRounded />}
                onClick={() => void handleStartOrStop()}
                sx={{ minWidth: 132 }}
              >
                {state.running
                  ? msg.speedtest.stop
                  : state.download > 0
                    ? msg.speedtest.again
                    : msg.speedtest.start}
              </Button>
            </Stack>

            {(serverSubtitle || state['exit-ip']) && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 1, fontFamily: flagFontFamily }}
              >
                {serverSubtitle}
                {state['exit-ip'] ? ` · IP: ${state['exit-ip']}` : ''}
                {state.outbound?.chains?.length ? ` · ${state.outbound.chains.join(' → ')}` : ''}
              </Typography>
            )}
          </CardContent>
        </Card>

        <Grid container spacing={2} columns={{ xs: 12, md: 12 }}>
          <Grid size={{ xs: 12, md: 5 }}>
            <Card variant="outlined" sx={{ height: '100%' }}>
              <CardContent sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <SpeedGauge
                  bps={gaugeBps}
                  phase={state.phase}
                  progress={state.progress}
                  running={state.running}
                />
              </CardContent>
            </Card>
          </Grid>

          <Grid size={{ xs: 12, md: 7 }}>
            <Grid container spacing={1.5} columns={{ xs: 12, sm: 12 }}>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile
                  label={msg.speedtest.download}
                  value={state.download > 0 ? formatSpeedFull(state.download) : '-'}
                  subValue={
                    downloadPeak > 0
                      ? `${msg.speedtest.peak} ${formatSpeedFull(downloadPeak)}`
                      : undefined
                  }
                  highlight="primary"
                />
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile
                  label={msg.speedtest.upload}
                  value={
                    state.upload < 0
                      ? '-'
                      : state.upload > 0
                        ? formatSpeedFull(state.upload)
                        : '-'
                  }
                  subValue={
                    state.upload >= 0 && uploadPeak > 0
                      ? `${msg.speedtest.peak} ${formatSpeedFull(uploadPeak)}`
                      : undefined
                  }
                  highlight="secondary"
                />
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile
                  label={msg.speedtest.latency}
                  value={state.latency > 0 ? `${Math.round(state.latency)} ms` : '-'}
                  subValue={
                    state.jitter > 0
                      ? `${msg.speedtest.jitter} ±${Math.round(state.jitter)} ms`
                      : undefined
                  }
                />
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile
                  label={msg.speedtest.packetLoss}
                  value={
                    (state['packet-loss-sent'] ?? 0) > 0
                      ? `${(state['packet-loss'] ?? 0).toFixed(1)}%`
                      : '-'
                  }
                  subValue={
                    (state['packet-loss-sent'] ?? 0) > 0
                      ? `${(state['packet-loss-mode'] || 'udp').toUpperCase()} · ${state['packet-loss-lost'] ?? 0}/${state['packet-loss-sent']}`
                      : undefined
                  }
                  valueColor={
                    (state['packet-loss-sent'] ?? 0) > 0
                      ? (state['packet-loss'] ?? 0) === 0
                        ? 'success.main'
                        : (state['packet-loss'] ?? 0) <= 2
                          ? 'warning.main'
                          : 'error.main'
                      : undefined
                  }
                />
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile label={msg.speedtest.loadedLatency} value={loadedLatencyStr} />
              </Grid>
              <Grid size={{ xs: 6, sm: 4 }}>
                <MetricTile
                  label={msg.speedtest.rpmAndTraffic}
                  value={
                    state.bytes > 0
                      ? `${state.rpm > 0 ? `${state.rpm} RPM · ` : ''}${formatBytes(state.bytes)}`
                      : '-'
                  }
                />
              </Grid>
            </Grid>

            <Box sx={{ mt: 1.5 }}>
              <LiveChart
                downloadPoints={downloadCurve}
                uploadPoints={uploadCurve}
                downloadPeak={downloadPeak}
                uploadPeak={uploadPeak}
                downloadAvg={state.download}
                uploadAvg={state.upload > 0 ? state.upload : 0}
                activePhase={state.phase}
              />
            </Box>
          </Grid>
        </Grid>

        <PacketLossCard
          proxy={selectedProxy}
          outboundLabel={outboundLabel}
          speedTestRunning={state.running}
        />

        <PacketLossMonitorCard selectedProxy={selectedProxy} outboundLabel={outboundLabel} />
      </Stack>

      <OutboundPickerDialog
        open={pickerOpen}
        selected={selectedProxy}
        onSelect={setSelectedProxy}
        onClose={() => {
          setPickerOpen(false)
          refreshOutbounds()
        }}
      />

      <SpeedTestSettingsDialog
        open={settingsOpen}
        settings={settings}
        proxy={selectedProxy}
        onSave={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <SpeedTestHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </BasePage>
  )
}

const MetricTile = ({
  label,
  value,
  subValue,
  highlight,
  valueColor,
}: {
  label: string
  value: string
  subValue?: string
  highlight?: 'primary' | 'secondary'
  valueColor?: string
}) => (
  <Card variant="outlined" sx={{ height: '100%' }}>
    <CardContent sx={{ py: '12px !important' }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {label}
      </Typography>
      <Typography
        variant="subtitle1"
        sx={{
          color: valueColor ?? (highlight ? `${highlight}.main` : 'text.primary'),
          fontWeight: 700,
          mt: 0.25,
          fontVariantNumeric: 'tabular-nums',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {value}
      </Typography>
      {subValue && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{
            display: 'block',
            mt: 0.25,
            fontSize: 11,
            fontVariantNumeric: 'tabular-nums',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {subValue}
        </Typography>
      )}
    </CardContent>
  </Card>
)

export default SpeedTestPage
