import {
  DeleteOutlineOutlined,
  RefreshOutlined,
  RouteOutlined,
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
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  type MonitorMode,
  type MonitorProbeProtocol,
  type MonitorQueryResult,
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

import { MonitorChart } from './monitor-chart'
import { proxyColorAt } from './monitor-chart-utils'
import { MonitorNodesDialog } from './monitor-nodes-dialog'

interface PacketLossMonitorCardProps {
  selectedProxy: string
  outboundLabel: string
}

const HTTP_TARGET_PRESETS = [
  { value: 'google', label: 'Google' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'github', label: 'GitHub' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'cloudflare', label: 'Cloudflare' },
] as const

const HTTP_PRESET_VALUES = new Set<string>(HTTP_TARGET_PRESETS.map((p) => p.value))

const compactSelectSx = (height = 28) => ({
  height,
  fontSize: 12,
  '& .MuiSelect-select': {
    py: 0,
    pl: 1.25,
    pr: '28px !important',
    height: `${height}px`,
    minHeight: 'unset !important',
    display: 'flex',
    alignItems: 'center',
    boxSizing: 'border-box',
    lineHeight: 1.2,
  },
  '& .MuiSelect-icon': {
    right: 6,
    fontSize: 18,
  },
})

const DEFAULT_MON_SETTINGS: MonitorSettings = {
  enabled: false,
  mode: 'periodic',
  interval_minutes: 5,
  continuous_sec: 3,
  bucket_minutes: 5,
  proxy: '',
  proxies: [],
  target: 'auto',
  probe_protocol: 'auto',
  http_target: 'google',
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

function getConfiguredProxies(cfg: MonitorSettings): string[] {
  if (cfg.proxies && cfg.proxies.length > 0) return cfg.proxies
  if (cfg.proxy && cfg.proxy.trim()) return [cfg.proxy.trim()]
  return []
}

export const PacketLossMonitorCard = (_props: PacketLossMonitorCardProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [settings, setSettings] = useState<MonitorSettings>(DEFAULT_MON_SETTINGS)
  const [status, setStatus] = useState<MonitorStatus | null>(null)
  const [query, setQuery] = useState<MonitorQueryResult>(EMPTY_QUERY)
  const [hours, setHours] = useState<number>(24)
  const [deviceFilter, setDeviceFilter] = useState<string>('')
  const [activeProxy, setActiveProxy] = useState<string>('') // '' = all/compare; non-empty = single node detail
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [nodesDialogOpen, setNodesDialogOpen] = useState(false)
  const [probing, setProbing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [customHttpMode, setCustomHttpMode] = useState(false)
  const [customHttpDraft, setCustomHttpDraft] = useState('')
  const [err, setErr] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    try {
      const [cfgRes, stRes, qRes] = await Promise.all([
        fetchMonitorSettings(),
        fetchMonitorStatus(),
        fetchMonitorSamples(hours, deviceFilter),
      ])
      if (cfgRes?.settings) {
        setSettings(cfgRes.settings)
        const ht = (cfgRes.settings.http_target ?? '').trim()
        if (ht && !HTTP_PRESET_VALUES.has(ht.toLowerCase())) {
          setCustomHttpMode(true)
          setCustomHttpDraft(ht)
        }
      }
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

  const handleApplyNodes = (proxies: string[]) => {
    void saveSettings({
      ...settings,
      proxies,
      proxy: proxies.length === 1 ? proxies[0] : '',
    })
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
      setActiveProxy('')
      setZoomRange(null)
      await loadData()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  const configuredProxies = useMemo(() => getConfiguredProxies(settings), [settings])
  const probeProtocol: MonitorProbeProtocol = settings.probe_protocol === 'http' ? 'http' : 'auto'
  const httpTargetVal = (settings.http_target ?? 'google').trim() || 'google'
  const isCustomHttpSelected = customHttpMode || !HTTP_PRESET_VALUES.has(httpTargetVal.toLowerCase())
  const currentTargetLabel = useMemo(() => {
    if (probeProtocol === 'http') {
      const preset = HTTP_TARGET_PRESETS.find((p) => p.value === httpTargetVal.toLowerCase())
      if (preset) return preset.label
      return httpTargetVal.replace(/^https?:\/\//i, '').split('/')[0] || httpTargetVal
    }
    switch (settings.target) {
      case 'google':
        return 'Google STUN'
      case 'cloudflare':
        return 'Cloudflare STUN'
      default:
        return 'Cloudflare / Google STUN'
    }
  }, [probeProtocol, httpTargetVal, settings.target])

  const orderedQueryProxies = useMemo(() => {
    const cfgSet = new Set(configuredProxies)
    const active = query.proxies.filter((p) => cfgSet.has(p))
    const rest = query.proxies.filter((p) => !cfgSet.has(p))
    return [...active, ...rest]
  }, [configuredProxies, query.proxies])

  // Deterministic node color order: configured first, then historical
  const nodeOrder = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const p of [...configuredProxies, ...query.proxies]) {
      if (p && !seen.has(p)) {
        seen.add(p)
        out.push(p)
      }
    }
    return out
  }, [configuredProxies, query.proxies])

  // Derive valid activeProxy without calling setState inside an effect
  const effectiveActiveProxy = activeProxy && query.proxies.includes(activeProxy) ? activeProxy : ''

  // Per-node quick stats for the selector bar
  const perNodeStats = useMemo(() => {
    const map = new Map<string, { count: number; avgLoss: number }>()
    const sums = new Map<string, { n: number; loss: number }>()
    for (const s of query.samples) {
      const prev = sums.get(s.proxy) ?? { n: 0, loss: 0 }
      prev.n += 1
      prev.loss += s.loss_rate
      sums.set(s.proxy, prev)
    }
    sums.forEach((v, k) => map.set(k, { count: v.n, avgLoss: v.n > 0 ? v.loss / v.n : 0 }))
    return map
  }, [query.samples])

  const viewSamples = useMemo(() => {
    if (!effectiveActiveProxy) return query.samples
    return query.samples.filter((s) => s.proxy === effectiveActiveProxy)
  }, [query.samples, effectiveActiveProxy])

  const statsSamples = useMemo(() => {
    if (!zoomRange) return viewSamples
    const [zStart, zEnd] = zoomRange
    return viewSamples.filter((s) => s.time >= zStart && s.time <= zEnd)
  }, [viewSamples, zoomRange])

  const viewStats = useMemo(() => {
    const n = statsSamples.length
    if (n === 0) {
      return {
        count: 0,
        avgLoss: 0,
        peakLoss: 0,
        peakTime: 0,
        peakProxy: '',
        alerts: 0,
        avgRtt: 0,
        avgP95: 0,
        hasDirect: false,
        directAvgLoss: 0,
      }
    }
    let sumLoss = 0
    let sumRtt = 0
    let rttCount = 0
    let sumP95 = 0
    let p95Count = 0
    let alerts = 0
    let peakLoss = -1
    let peakTime = 0
    let peakProxy = ''
    let sumDirectLoss = 0
    let directCount = 0
    for (const s of statsSamples) {
      sumLoss += s.loss_rate
      if (s.avg_rtt > 0) {
        sumRtt += s.avg_rtt
        rttCount++
      }
      if (s.p95_rtt > 0) {
        sumP95 += s.p95_rtt
        p95Count++
      }
      if (s.loss_rate > settings.alert_threshold) alerts++
      if (s.loss_rate > peakLoss) {
        peakLoss = s.loss_rate
        peakTime = s.time
        peakProxy = s.proxy
      }
      if (s.has_direct) {
        sumDirectLoss += s.direct_loss_rate ?? 0
        directCount++
      }
    }
    return {
      count: n,
      avgLoss: sumLoss / n,
      peakLoss,
      peakTime,
      peakProxy,
      alerts,
      avgRtt: rttCount > 0 ? sumRtt / rttCount : 0,
      avgP95: p95Count > 0 ? sumP95 / p95Count : 0,
      hasDirect: directCount > 0,
      directAvgLoss: directCount > 0 ? sumDirectLoss / directCount : 0,
    }
  }, [statsSamples, settings.alert_threshold])

  const multiChartMode = !effectiveActiveProxy && query.proxies.length > 1
  const nodesBtnLabel =
    configuredProxies.length === 0
      ? `${msg.speedtest.monTargetNode}: ${msg.speedtest.monTargetFollow}`
      : configuredProxies.length === 1
        ? `${msg.speedtest.monTargetNode}: ${configuredProxies[0]}`
        : msg.speedtest.monSelectedCountFmt.replace('{n}', String(configuredProxies.length))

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

          {/* 监控配置栏（第 1 行：采样调度与节点） */}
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
                  sx={compactSelectSx(28)}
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
                  sx={compactSelectSx(28)}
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
              icon={<RouteOutlined sx={{ fontSize: 15 }} />}
              color={configuredProxies.length > 0 ? 'primary' : 'default'}
              variant="outlined"
              clickable
              label={nodesBtnLabel}
              onClick={() => setNodesDialogOpen(true)}
              sx={{ height: 28, fontSize: 11.5, maxWidth: 260 }}
            />

            <FormControl size="small" sx={{ minWidth: 88 }}>
              <Select
                value={[1, 2, 5, 10].includes(settings.alert_threshold) ? settings.alert_threshold : 2}
                onChange={(e) =>
                  void saveSettings({ ...settings, alert_threshold: Number(e.target.value) })
                }
                sx={compactSelectSx(28)}
              >
                {[1, 2, 5, 10].map((n) => (
                  <MenuItem key={n} value={n} sx={{ fontSize: 12 }}>
                    {msg.speedtest.monThresholdFmt.replace('{n}', String(n))}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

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

          {/* 监控配置栏（第 2 行：端到端探测协议与国外网站目标） */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}
          >
            <ToggleButtonGroup
              size="small"
              exclusive
              value={probeProtocol}
              onChange={(_e, val: MonitorProbeProtocol | null) => {
                if (val) void saveSettings({ ...settings, probe_protocol: val })
              }}
              sx={{ height: 28 }}
            >
              <ToggleButton value="auto" sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monProtoUDP}
              </ToggleButton>
              <ToggleButton value="http" sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monProtoHTTP}
              </ToggleButton>
            </ToggleButtonGroup>

            {probeProtocol === 'auto' ? (
              <FormControl size="small" sx={{ minWidth: 122 }}>
                <Select
                  value={
                    settings.target === 'cloudflare' || settings.target === 'google'
                      ? settings.target
                      : 'auto'
                  }
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      target: e.target.value as MonitorSettings['target'],
                    })
                  }
                  sx={compactSelectSx(28)}
                >
                  <MenuItem value="auto" sx={{ fontSize: 12 }}>
                    {msg.speedtest.plTargetAuto}
                  </MenuItem>
                  <MenuItem value="cloudflare" sx={{ fontSize: 12 }}>
                    {msg.speedtest.plTargetCloudflare}
                  </MenuItem>
                  <MenuItem value="google" sx={{ fontSize: 12 }}>
                    {msg.speedtest.plTargetGoogle}
                  </MenuItem>
                </Select>
              </FormControl>
            ) : (
              <>
                <FormControl size="small" sx={{ minWidth: 120 }}>
                  <Select
                    value={isCustomHttpSelected ? '__custom__' : httpTargetVal.toLowerCase()}
                    onChange={(e) => {
                      const v = String(e.target.value)
                      if (v === '__custom__') {
                        setCustomHttpMode(true)
                        setCustomHttpDraft(
                          HTTP_PRESET_VALUES.has(httpTargetVal.toLowerCase()) ? '' : httpTargetVal,
                        )
                      } else {
                        setCustomHttpMode(false)
                        void saveSettings({ ...settings, http_target: v })
                      }
                    }}
                    sx={compactSelectSx(28)}
                  >
                    {HTTP_TARGET_PRESETS.map((p) => (
                      <MenuItem key={p.value} value={p.value} sx={{ fontSize: 12 }}>
                        {p.label}
                      </MenuItem>
                    ))}
                    <MenuItem value="__custom__" sx={{ fontSize: 12 }}>
                      {msg.speedtest.monHttpTargetCustom}
                    </MenuItem>
                  </Select>
                </FormControl>

                {isCustomHttpSelected && (
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                    <TextField
                      size="small"
                      placeholder={msg.speedtest.monHttpUrlPlaceholder}
                      value={customHttpDraft}
                      onChange={(e) => setCustomHttpDraft(e.target.value)}
                      sx={{
                        width: { xs: 180, sm: 230 },
                        '& .MuiInputBase-root': { height: 28, fontSize: 12 },
                        '& .MuiInputBase-input': { py: 0, px: 1 },
                      }}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={
                        !customHttpDraft.trim().startsWith('http://') &&
                        !customHttpDraft.trim().startsWith('https://')
                      }
                      onClick={() =>
                        void saveSettings({ ...settings, http_target: customHttpDraft.trim() })
                      }
                      sx={{ height: 28, minWidth: 52, fontSize: 11.5, px: 1 }}
                    >
                      {msg.speedtest.monHttpUrlApply}
                    </Button>
                  </Stack>
                )}
              </>
            )}

            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
              {msg.speedtest.monPathHintFmt.replace('{t}', currentTargetLabel)}
            </Typography>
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
                badge={zoomRange ? msg.speedtest.monZoomBadge : undefined}
                value={viewStats.count > 0 ? `${viewStats.avgLoss.toFixed(1)}%` : '-'}
                sub={
                  viewStats.hasDirect
                    ? msg.speedtest.monDirectVsFmt.replace('{d}', viewStats.directAvgLoss.toFixed(1))
                    : undefined
                }
                color={
                  viewStats.count === 0
                    ? undefined
                    : viewStats.avgLoss === 0
                      ? 'success.main'
                      : viewStats.avgLoss <= settings.alert_threshold
                        ? 'warning.main'
                        : 'error.main'
                }
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monPeakLoss}
                badge={zoomRange ? msg.speedtest.monZoomBadge : undefined}
                value={viewStats.count > 0 ? `${viewStats.peakLoss.toFixed(1)}%` : '-'}
                sub={
                  viewStats.peakTime
                    ? `${fmtShortTime(viewStats.peakTime, hours)}${multiChartMode && viewStats.peakProxy ? ` · ${viewStats.peakProxy}` : ''}`
                    : undefined
                }
                color={
                  viewStats.count === 0
                    ? undefined
                    : viewStats.peakLoss > settings.alert_threshold
                      ? 'error.main'
                      : undefined
                }
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monAlerts}
                badge={zoomRange ? msg.speedtest.monZoomBadge : undefined}
                value={viewStats.count > 0 ? String(viewStats.alerts) : '-'}
                sub={`> ${settings.alert_threshold}%`}
                color={viewStats.alerts > 0 ? 'warning.main' : 'success.main'}
              />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatMini
                label={msg.speedtest.monAvgRtt}
                badge={zoomRange ? msg.speedtest.monZoomBadge : undefined}
                value={viewStats.avgRtt > 0 ? `${Math.round(viewStats.avgRtt)} ms` : '-'}
                sub={
                  viewStats.avgP95 > 0
                    ? msg.speedtest.monAvgP95Fmt.replace('{p}', String(Math.round(viewStats.avgP95)))
                    : undefined
                }
              />
            </Grid>
          </Grid>

          {/* 时间范围 & 设备筛选 */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}
          >
            <ToggleButtonGroup
              size="small"
              exclusive
              value={hours}
              onChange={(_e, val: number | null) => {
                if (val) {
                  setHours(val)
                  setZoomRange(null)
                }
              }}
              sx={{ height: 26 }}
            >
              <ToggleButton value={1} sx={{ px: 1.1, py: 0, fontSize: 11.5 }}>
                {msg.speedtest.monRange1h}
              </ToggleButton>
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
              <FormControl size="small" sx={{ minWidth: 128 }}>
                <Select
                  displayEmpty
                  value={deviceFilter}
                  onChange={(e) => {
                    setDeviceFilter(e.target.value)
                    setZoomRange(null)
                  }}
                  renderValue={(val) => (val ? String(val) : msg.speedtest.syncAllDevices)}
                  sx={compactSelectSx(28)}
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

          {/* 多节点视图快速切换条 */}
          {orderedQueryProxies.length > 1 && (
            <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.75, alignItems: 'center' }}>
              <Chip
                size="small"
                clickable
                color={effectiveActiveProxy === '' ? 'primary' : 'default'}
                variant={effectiveActiveProxy === '' ? 'filled' : 'outlined'}
                label={msg.speedtest.monNodesAllCompareFmt.replace('{n}', String(orderedQueryProxies.length))}
                onClick={() => {
                  setActiveProxy('')
                  setZoomRange(null)
                }}
                sx={{ height: 24, fontSize: 11.5 }}
              />
              {orderedQueryProxies.map((proxy) => {
                const idx = Math.max(0, nodeOrder.indexOf(proxy))
                const dotColor = proxyColorAt(idx)
                const st = perNodeStats.get(proxy)
                const isActive = effectiveActiveProxy === proxy
                return (
                  <Tooltip key={proxy} title={proxy} arrow enterDelay={400}>
                    <Chip
                      size="small"
                      clickable
                      color={isActive ? 'primary' : 'default'}
                      variant={isActive ? 'filled' : 'outlined'}
                      icon={
                        <Box
                          sx={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            bgcolor: isActive ? 'primary.contrastText' : dotColor,
                            ml: '6px !important',
                          }}
                        />
                      }
                      label={`${proxy}${st ? ` · ${st.avgLoss.toFixed(1)}%` : ''}`}
                      onClick={() => {
                        setActiveProxy(isActive ? '' : proxy)
                        setZoomRange(null)
                      }}
                      sx={{ height: 24, fontSize: 11.5, fontVariantNumeric: 'tabular-nums', maxWidth: 220 }}
                    />
                  </Tooltip>
                )
              })}
            </Stack>
          )}

          {/* 优化后的上下联动双轨趋势图 */}
          {viewSamples.length === 0 ? (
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
            <MonitorChart
              key={`${hours}-${deviceFilter}-${effectiveActiveProxy || '__all__'}`}
              samples={viewSamples}
              nodeOrder={nodeOrder}
              multiMode={multiChartMode}
              alertThreshold={settings.alert_threshold}
              hours={hours}
              onSelectProxy={(p) => {
                setActiveProxy(p)
                setZoomRange(null)
              }}
              onZoomChange={setZoomRange}
            />
          )}
        </Stack>
      </CardContent>

      <MonitorNodesDialog
        open={nodesDialogOpen}
        selected={configuredProxies}
        onApply={handleApplyNodes}
        onClose={() => setNodesDialogOpen(false)}
      />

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
  badge,
  value,
  sub,
  color,
}: {
  label: string
  badge?: string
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
      <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center' }}>
        <Typography variant="caption" color="text.secondary">
          {label}
        </Typography>
        {badge && (
          <Box
            sx={{
              px: 0.5,
              py: 0.05,
              borderRadius: 0.75,
              bgcolor: alpha(theme.palette.primary.main, isDark ? 0.22 : 0.12),
              color: 'primary.main',
              fontSize: 9.5,
              fontWeight: 700,
              lineHeight: 1.3,
            }}
          >
            {badge}
          </Box>
        )}
      </Stack>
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
          sx={{ display: 'block', fontSize: 11, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {sub}
        </Typography>
      )}
    </Box>
  )
}
