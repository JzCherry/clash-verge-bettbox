import {
  DeleteOutlineOutlined,
  RefreshOutlined,
  TimelineOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  type MonitorMode,
  type MonitorQueryResult,
  type MonitorSample,
  type MonitorSettings,
  type MonitorStatus,
  clearMonitorSamples,
  fetchMonitorSamples,
  fetchMonitorSettings,
  fetchMonitorStatus,
  triggerMonitorProbeNow,
  updateMonitorSettings,
} from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

interface PacketLossMonitorCardProps {
  selectedProxy: string
  outboundLabel: string
}

const DEFAULT_MON_SETTINGS: MonitorSettings = {
  enabled: false,
  mode: 'periodic',
  interval_minutes: 5,
  continuous_sec: 3,
  bucket_minutes: 5,
  proxy: '',
  target: 'auto',
  compare_direct: false,
  burst_verify: true,
  alert_threshold: 2.0,
  retention_days: 7,
}

const EMPTY_QUERY: MonitorQueryResult = {
  samples: [],
  devices: [],
  proxies: [],
  avg_loss_rate: 0,
  peak_loss_rate: 0,
  alert_count: 0,
  avg_rtt: 0,
  direct_avg_loss_rate: 0,
  has_direct: false,
}

function fmtShortTime(ts: number, hours: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (hours > 24) {
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
  }
  return `${hh}:${mm}`
}

export const PacketLossMonitorCard = ({
  selectedProxy,
  outboundLabel,
}: PacketLossMonitorCardProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [settings, setSettings] = useState<MonitorSettings>(DEFAULT_MON_SETTINGS)
  const [status, setStatus] = useState<MonitorStatus | null>(null)
  const [query, setQuery] = useState<MonitorQueryResult>(EMPTY_QUERY)
  const [hours, setHours] = useState<number>(24)
  const [deviceFilter, setDeviceFilter] = useState<string>('')
  const [probing, setProbing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hovered, setHovered] = useState<MonitorSample | null>(null)

  const chartRef = useRef<HTMLDivElement | null>(null)
  const [chartWidth, setChartWidth] = useState(520)

  useEffect(() => {
    const el = chartRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width)
      if (w > 120) setChartWidth(w)
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [query.samples.length])

  const loadData = useCallback(async () => {
    try {
      const [cfgRes, stRes, qRes] = await Promise.all([
        fetchMonitorSettings(),
        fetchMonitorStatus(),
        fetchMonitorSamples(hours, deviceFilter),
      ])
      if (cfgRes?.settings) setSettings(cfgRes.settings)
      if (stRes) setStatus(stRes)
      if (qRes) setQuery(qRes)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }, [hours, deviceFilter])

  useEffect(() => {
    void loadData()
    const timer = window.setInterval(() => {
      void loadData()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [loadData])

  const saveSettings = async (next: MonitorSettings) => {
    setErr(null)
    setSettings(next)
    try {
      const saved = await updateMonitorSettings(next)
      setSettings(saved.settings)
      const st = await fetchMonitorStatus()
      setStatus(st)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  const handleProbeNow = async () => {
    setErr(null)
    setProbing(true)
    try {
      const res = await triggerMonitorProbeNow()
      if (!res.ok && res.error) setErr(res.error)
      await loadData()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setProbing(false)
    }
  }

  const handleClear = async () => {
    setErr(null)
    try {
      await clearMonitorSamples()
      setConfirmClear(false)
      await loadData()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  const chartHeight = 148
  const padL = 32
  const padR = 36
  const padT = 12
  const padB = 22
  const drawW = Math.max(10, chartWidth - padL - padR)
  const drawH = Math.max(10, chartHeight - padT - padB)

  const { maxLoss, maxRTT, xLabels, rttPath, directPath } = useMemo(() => {
    const samples = query.samples
    let mLoss = 10
    let mRTT = 60
    for (const s of samples) {
      if (s.loss_rate > mLoss) mLoss = s.loss_rate
      if (s.has_direct && (s.direct_loss_rate ?? 0) > mLoss) {
        mLoss = s.direct_loss_rate ?? 0
      }
      if (s.avg_rtt > mRTT) mRTT = s.avg_rtt
    }
    mLoss = Math.min(100, Math.ceil(mLoss / 10) * 10 || 10)
    mRTT = Math.ceil(mRTT * 1.2)

    const n = samples.length
    const xAt = (i: number) => (n <= 1 ? padL + drawW / 2 : padL + (i / (n - 1)) * drawW)
    const yLoss = (v: number) => padT + drawH - (Math.min(v, mLoss) / mLoss) * drawH
    const yRtt = (v: number) => padT + drawH - (Math.min(v, mRTT) / mRTT) * drawH

    let rPath = ''
    let dPath = ''
    samples.forEach((s, i) => {
      const x = xAt(i).toFixed(1)
      if (s.avg_rtt > 0) {
        const y = yRtt(s.avg_rtt).toFixed(1)
        rPath += rPath ? ` L ${x} ${y}` : `M ${x} ${y}`
      }
      if (s.has_direct) {
        const y = yLoss(s.direct_loss_rate ?? 0).toFixed(1)
        dPath += dPath ? ` L ${x} ${y}` : `M ${x} ${y}`
      }
    })

    const labels: Array<{ x: number; text: string }> = []
    if (n > 0) {
      const step = Math.max(1, Math.floor(n / 5))
      for (let i = 0; i < n; i += step) {
        labels.push({ x: xAt(i), text: fmtShortTime(samples[i].time, hours) })
      }
      if (labels[labels.length - 1]?.text !== fmtShortTime(samples[n - 1].time, hours)) {
        labels.push({ x: xAt(n - 1), text: fmtShortTime(samples[n - 1].time, hours) })
      }
    }

    return { maxLoss: mLoss, maxRTT: mRTT, xLabels: labels, rttPath: rPath, directPath: dPath }
  }, [query.samples, drawW, drawH, hours])

  const barW =
    query.samples.length > 0
      ? Math.max(2, Math.min(14, (drawW / Math.max(query.samples.length, 1)) * 0.65))
      : 4

  const hoveredText = hovered
    ? `${fmtShortTime(hovered.time, hours)} · ${hovered.device || '-'} · ${hovered.proxy} · ${hovered.loss_rate.toFixed(1)}% (${hovered.received}/${hovered.sent}) · ${Math.round(hovered.avg_rtt)} ms${
        hovered.burst_verified ? ` · ${msg.speedtest.monBurstTag}` : ''
      }${hovered.has_direct ? ` · ${msg.speedtest.monDirectVsFmt.replace('{d}', (hovered.direct_loss_rate ?? 0).toFixed(1))}` : ''}`
    : ''

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={1.5}>
          {/* 头部 */}
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <TimelineOutlined color="primary" fontSize="small" />
              <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                {msg.speedtest.monTitle}
              </Typography>
              <Chip
                size="small"
                color={status?.running ? 'success' : 'default'}
                variant={status?.running ? 'filled' : 'outlined'}
                label={status?.running ? msg.speedtest.monRunning : msg.speedtest.monPaused}
                sx={{ height: 20, fontSize: 11, fontWeight: 600 }}
              />
              {status?.running && settings.mode === 'continuous' && status.active_bucket_sent > 0 && (
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${status.active_bucket_sent} pkts · ${status.active_bucket_loss_rate.toFixed(1)}%`}
                  sx={{ height: 20, fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                />
              )}
            </Stack>

            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <FormControlLabel
                sx={{ mr: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={settings.enabled}
                    onChange={(e) => void saveSettings({ ...settings, enabled: e.target.checked })}
                  />
                }
                label={
                  <Typography variant="caption" sx={{ fontWeight: 600 }}>
                    {msg.speedtest.monEnable}
                  </Typography>
                }
              />
              <Button
                size="small"
                variant="outlined"
                startIcon={probing ? <CircularProgress size={14} /> : <RefreshOutlined />}
                disabled={probing}
                onClick={() => void handleProbeNow()}
                sx={{ height: 28, fontSize: 12 }}
              >
                {msg.speedtest.monProbeNow}
              </Button>
              {query.samples.length > 0 && (
                <Tooltip title={msg.speedtest.monClear} arrow>
                  <IconButton size="small" color="error" onClick={() => setConfirmClear(true)}>
                    <DeleteOutlineOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          </Stack>

          <Typography variant="caption" color="text.secondary">
            {msg.speedtest.monSubtitle}
          </Typography>

          {/* 监控配置栏 */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}
          >
            <ToggleButtonGroup
              size="small"
              exclusive
              value={settings.mode}
              onChange={(_e, val: MonitorMode | null) => {
                if (val) void saveSettings({ ...settings, mode: val })
              }}
              sx={{ height: 28 }}
            >
              <ToggleButton value="periodic" sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monModePeriodic}
              </ToggleButton>
              <ToggleButton value="continuous" sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monModeContinuous}
              </ToggleButton>
            </ToggleButtonGroup>

            {settings.mode === 'periodic' ? (
              <FormControl size="small" sx={{ minWidth: 108 }}>
                <Select
                  value={settings.interval_minutes}
                  onChange={(e) =>
                    void saveSettings({ ...settings, interval_minutes: Number(e.target.value) })
                  }
                  sx={{ height: 28, fontSize: 12 }}
                >
                  {[1, 5, 10, 15].map((n) => (
                    <MenuItem key={n} value={n} sx={{ fontSize: 12 }}>
                      {msg.speedtest.monIntervalFmt.replace('{n}', String(n))}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            ) : (
              <FormControl size="small" sx={{ minWidth: 96 }}>
                <Select
                  value={settings.continuous_sec}
                  onChange={(e) =>
                    void saveSettings({ ...settings, continuous_sec: Number(e.target.value) })
                  }
                  sx={{ height: 28, fontSize: 12 }}
                >
                  {[2, 3, 5].map((n) => (
                    <MenuItem key={n} value={n} sx={{ fontSize: 12 }}>
                      {msg.speedtest.monEverySecFmt.replace('{n}', String(n))}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}

            <Chip
              size="small"
              variant="outlined"
              clickable
              label={`${msg.speedtest.monTargetNode}: ${settings.proxy || msg.speedtest.monTargetFollow}`}
              onClick={() =>
                void saveSettings({
                  ...settings,
                  proxy: settings.proxy ? '' : selectedProxy,
                })
              }
              title={`点击切换：跟随默认 / 锁定当前（${outboundLabel}）`}
              sx={{ height: 28, fontSize: 11.5 }}
            />

            <FormControlLabel
              sx={{ ml: 0.25, mr: 0 }}
              control={
                <Switch
                  size="small"
                  checked={settings.compare_direct}
                  onChange={(e) =>
                    void saveSettings({ ...settings, compare_direct: e.target.checked })
                  }
                />
              }
              label={
                <Typography variant="caption">{msg.speedtest.monCompareDirect}</Typography>
              }
            />

            {settings.mode === 'periodic' && (
              <FormControlLabel
                sx={{ ml: 0.25, mr: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={settings.burst_verify}
                    onChange={(e) =>
                      void saveSettings({ ...settings, burst_verify: e.target.checked })
                    }
                  />
                }
                label={
                  <Typography variant="caption">{msg.speedtest.monBurstVerify}</Typography>
                }
              />
            )}
          </Stack>

          {(err || status?.last_error) && (
            <Alert severity="warning" sx={{ py: 0.25 }}>
              <Typography variant="caption">{err || status?.last_error}</Typography>
            </Alert>
          )}

          {/* 4 格统计摘要 */}
          <Grid container spacing={1.25} columns={{ xs: 12, sm: 12 }}>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monAvgLoss}
                value={query.samples.length > 0 ? `${query.avg_loss_rate.toFixed(1)}%` : '-'}
                sub={
                  query.has_direct
                    ? msg.speedtest.monDirectVsFmt.replace('{d}', query.direct_avg_loss_rate.toFixed(1))
                    : undefined
                }
                color={
                  query.samples.length === 0
                    ? undefined
                    : query.avg_loss_rate === 0
                      ? 'success.main'
                      : query.avg_loss_rate <= 2
                        ? 'warning.main'
                        : 'error.main'
                }
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monPeakLoss}
                value={query.samples.length > 0 ? `${query.peak_loss_rate.toFixed(1)}%` : '-'}
                sub={query.peak_time ? fmtShortTime(query.peak_time, hours) : undefined}
                color={
                  query.samples.length === 0
                    ? undefined
                    : query.peak_loss_rate > 2
                      ? 'error.main'
                      : undefined
                }
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monAlerts}
                value={query.samples.length > 0 ? String(query.alert_count) : '-'}
                sub={`> ${settings.alert_threshold.toFixed(0)}%`}
                color={query.alert_count > 0 ? 'warning.main' : undefined}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monAvgRtt}
                value={query.avg_rtt > 0 ? `${Math.round(query.avg_rtt)} ms` : '-'}
              />
            </Grid>
          </Grid>

          {/* 时间范围与设备筛选 */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
          >
            <ToggleButtonGroup
              size="small"
              exclusive
              value={hours}
              onChange={(_e, val: number | null) => {
                if (val) setHours(val)
              }}
              sx={{ height: 26 }}
            >
              <ToggleButton value={6} sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monRange6h}
              </ToggleButton>
              <ToggleButton value={24} sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monRange24h}
              </ToggleButton>
              <ToggleButton value={168} sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monRange7d}
              </ToggleButton>
            </ToggleButtonGroup>

            {query.devices.length > 0 && (
              <FormControl size="small" sx={{ minWidth: 120 }}>
                <Select
                  displayEmpty
                  value={deviceFilter}
                  onChange={(e) => setDeviceFilter(e.target.value)}
                  sx={{ height: 26, fontSize: 11.5 }}
                >
                  <MenuItem value="" sx={{ fontSize: 12 }}>
                    {msg.speedtest.syncAllDevices}
                  </MenuItem>
                  {query.devices.map((d) => (
                    <MenuItem key={d} value={d} sx={{ fontSize: 12 }}>
                      {d}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
          </Stack>

          {/* 趋势图 */}
          {query.samples.length === 0 ? (
            <Box
              sx={{
                py: 3,
                px: 2,
                borderRadius: 1.75,
                bgcolor: alpha(theme.palette.text.primary, isDark ? 0.04 : 0.025),
                border: '1px dashed',
                borderColor: 'divider',
                textAlign: 'center',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {msg.speedtest.monEmpty}
              </Typography>
            </Box>
          ) : (
            <Box
              sx={{
                p: 1.25,
                borderRadius: 1.75,
                border: 1,
                borderColor: 'divider',
                bgcolor: alpha(theme.palette.text.primary, isDark ? 0.03 : 0.015),
              }}
              onMouseLeave={() => setHovered(null)}
            >
              <Typography
                variant="caption"
                color={hovered ? 'text.primary' : 'text.secondary'}
                sx={{
                  display: 'block',
                  minHeight: 18,
                  mb: 0.5,
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: hovered ? 600 : 400,
                }}
              >
                {hoveredText || `${query.samples.length} samples`}
              </Typography>

              <Box ref={chartRef} sx={{ width: '100%', height: chartHeight }}>
                <svg width={chartWidth} height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
                  {[0, 0.5, 1].map((frac) => {
                    const y = padT + drawH * (1 - frac)
                    return (
                      <g key={frac}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartWidth - padR}
                          y2={y}
                          stroke={theme.palette.divider}
                          strokeDasharray={frac === 0 ? undefined : '2 3'}
                          strokeWidth={1}
                        />
                        <text
                          x={padL - 4}
                          y={y + 3}
                          textAnchor="end"
                          fontSize={9.5}
                          fill={theme.palette.text.secondary}
                        >
                          {Math.round(maxLoss * frac)}%
                        </text>
                        <text
                          x={chartWidth - padR + 4}
                          y={y + 3}
                          textAnchor="start"
                          fontSize={9.5}
                          fill={theme.palette.text.secondary}
                        >
                          {Math.round(maxRTT * frac)}ms
                        </text>
                      </g>
                    )
                  })}

                  {/* 丢包率柱状 */}
                  {query.samples.map((s, i) => {
                    const n = query.samples.length
                    const cx = n <= 1 ? padL + drawW / 2 : padL + (i / (n - 1)) * drawW
                    const h = s.loss_rate > 0 ? Math.max(3, (Math.min(s.loss_rate, maxLoss) / maxLoss) * drawH) : 2
                    const y = padT + drawH - h
                    const color =
                      s.loss_rate === 0
                        ? alpha(theme.palette.success.main, 0.55)
                        : s.loss_rate <= settings.alert_threshold
                          ? theme.palette.warning.main
                          : theme.palette.error.main
                    return (
                      <rect
                        key={s.id || `${s.time}-${i}`}
                        x={cx - barW / 2}
                        y={y}
                        width={barW}
                        height={h}
                        rx={1.5}
                        fill={color}
                        opacity={hovered?.id && hovered.id === s.id ? 1 : 0.85}
                        onMouseEnter={() => setHovered(s)}
                      />
                    )
                  })}

                  {/* 直连对照虚线 */}
                  {directPath && (
                    <path
                      d={directPath}
                      fill="none"
                      stroke={theme.palette.info.main}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                    />
                  )}

                  {/* 平均延迟折线 */}
                  {rttPath && (
                    <path
                      d={rttPath}
                      fill="none"
                      stroke={theme.palette.primary.main}
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* X 轴时间刻度 */}
                  {xLabels.map((lbl, idx) => (
                    <text
                      key={`${lbl.text}-${idx}`}
                      x={lbl.x}
                      y={chartHeight - 5}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill={theme.palette.text.secondary}
                    >
                      {lbl.text}
                    </text>
                  ))}
                </svg>
              </Box>

              <Stack direction="row" spacing={1.5} sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                <Dot color={theme.palette.error.main} label={msg.speedtest.monLegendLoss} />
                <Dot color={theme.palette.primary.main} label={msg.speedtest.monLegendRtt} />
                {query.has_direct && (
                  <Dot color={theme.palette.info.main} label={msg.speedtest.monLegendDirect} />
                )}
              </Stack>
            </Box>
          )}
        </Stack>
      </CardContent>

      <Dialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        <DialogTitle>{msg.speedtest.monClear}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            {msg.speedtest.monClearConfirm}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setConfirmClear(false)}>{msg.speedtest.cancel}</Button>
          <Button color="error" variant="contained" onClick={() => void handleClear()}>
            {msg.speedtest.confirm}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  )
}

const StatMini = ({
  label,
  value,
  sub,
  color,
}: {
  label: string
  value: string
  sub?: string
  color?: string
}) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  return (
    <Box
      sx={{
        p: 1.25,
        borderRadius: 1.75,
        bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
        height: '100%',
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {label}
      </Typography>
      <Typography
        variant="h6"
        sx={{
          fontWeight: 700,
          lineHeight: 1.25,
          color: color ?? 'text.primary',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </Typography>
      {sub && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
        >
          {sub}
        </Typography>
      )}
    </Box>
  )
}

const Dot = ({ color, label }: { color: string; label: string }) => (
  <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
    <Box sx={{ width: 8, height: 8, borderRadius: 0.5, bgcolor: color }} />
    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
      {label}
    </Typography>
  </Stack>
)
