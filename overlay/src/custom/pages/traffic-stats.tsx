import {
  ChevronLeftOutlined,
  ChevronRightOutlined,
  RefreshOutlined,
  SettingsOutlined,
  TodayOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Button,
  Chip,
  Grid,
  IconButton,
  LinearProgress,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BasePage } from '@/components/base'
import {
  type TrafficSettings,
  type TrafficStatsResult,
  type TrafficStorageStatus,
  fetchTrafficSettings,
  fetchTrafficStats,
  updateTrafficSettings,
} from '@/custom/api/traffic'
import {
  type TrafficPeriod,
  computeRange,
  formatDayKey,
  formatRangeLabel,
  parseDayKey,
} from '@/custom/components/traffic/format'
import { HostDetailDialog } from '@/custom/components/traffic/host-detail-dialog'
import { OverviewChart } from '@/custom/components/traffic/overview-chart'
import { RankList } from '@/custom/components/traffic/rank-list'
import { TrafficSettingsDialog } from '@/custom/components/traffic/settings-dialog'
import { TrendChart } from '@/custom/components/traffic/trend-chart'
import { useCustomMessages } from '@/custom/i18n'

const EMPTY_RESULT: TrafficStatsResult = {
  up: 0,
  down: 0,
  proxy_up: 0,
  proxy_down: 0,
  series: [],
  hosts: [],
  processes: [],
  nodes: [],
  profiles: [],
  rules: [],
  rule_hits: 0,
  since: '',
}

export const TrafficStatsPage = () => {
  const msg = useCustomMessages()

  const [period, setPeriod] = useState<TrafficPeriod>('day')
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TrafficStatsResult>(EMPTY_RESULT)
  const [settings, setSettings] = useState<TrafficSettings | null>(null)
  const [storage, setStorage] = useState<TrafficStorageStatus | null>(null)
  const [selectedHost, setSelectedHost] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const serialRef = useRef(0)
  const range = useMemo(() => computeRange(period, offset), [period, offset])
  const startKey = formatDayKey(range.start)
  const endKey = formatDayKey(range.end)
  const isLive = period === 'day' && offset === 0

  const loadData = useCallback(
    async (silent = false) => {
      const serial = ++serialRef.current
      if (!silent) {
        setLoading(true)
      }
      try {
        const [statsRes, cfgRes] = await Promise.all([
          fetchTrafficStats({ start: startKey, end: endKey, top: 80 }),
          fetchTrafficSettings(),
        ])
        if (serial !== serialRef.current) return
        setResult(statsRes)
        setSettings(cfgRes.settings)
        setStorage(cfgRes.storage)
        setError(null)
      } catch (err) {
        if (serial !== serialRef.current) return
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (serial === serialRef.current) {
          setLoading(false)
        }
      }
    },
    [startKey, endKey],
  )

  useEffect(() => {
    void loadData(false)
  }, [loadData])

  useEffect(() => {
    if (!isLive) return
    const timer = window.setInterval(() => {
      void loadData(true)
    }, 10000)
    return () => window.clearInterval(timer)
  }, [isLive, loadData])

  const handleOpenDay = useCallback((dayKey: string) => {
    const target = parseDayKey(dayKey)
    if (!target) return
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000)
    if (diffDays < 0) return
    setPeriod('day')
    setOffset(diffDays)
  }, [])

  const handleQuickEnable = async () => {
    if (!settings) return
    try {
      const updated = await updateTrafficSettings({ ...settings, enable: true })
      setSettings(updated.settings)
      setStorage(updated.storage)
      void loadData(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const canGoBack = !result.since || startKey > result.since

  return (
    <BasePage
      title={msg.traffic.title}
      header={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {storage?.ws_connected && (
            <Chip size="small" color="success" variant="outlined" label={msg.traffic.liveBadge} />
          )}
          <Tooltip title={msg.status.refresh} arrow>
            <IconButton size="small" color="inherit" onClick={() => void loadData(false)}>
              <RefreshOutlined />
            </IconButton>
          </Tooltip>
          <Tooltip title={msg.traffic.settingsTitle} arrow>
            <IconButton size="small" color="inherit" onClick={() => setSettingsOpen(true)}>
              <SettingsOutlined />
            </IconButton>
          </Tooltip>
        </Stack>
      }
    >
      <Stack spacing={2} sx={{ pb: 2 }}>
        {loading && <LinearProgress />}

        {error && <Alert severity="error">{error}</Alert>}

        {settings && !settings.enable && (
          <Alert
            severity="warning"
            action={
              <Button color="inherit" size="small" onClick={() => void handleQuickEnable()}>
                {msg.traffic.enableNow}
              </Button>
            }
          >
            {msg.traffic.disabledTip}
          </Alert>
        )}

        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
        >
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={period}
              onChange={(_e, next: TrafficPeriod | null) => {
                if (!next) return
                setPeriod(next)
                setOffset(0)
              }}
            >
              <ToggleButton value="day">{msg.traffic.day}</ToggleButton>
              <ToggleButton value="week">{msg.traffic.week}</ToggleButton>
              <ToggleButton value="month">{msg.traffic.month}</ToggleButton>
            </ToggleButtonGroup>

            {result.since && (
              <Typography variant="caption" color="text.secondary">
                {msg.traffic.sinceLabel}: {result.since}
              </Typography>
            )}
          </Stack>

          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <IconButton
              size="small"
              disabled={!canGoBack}
              onClick={() => setOffset((prev) => prev + 1)}
            >
              <ChevronLeftOutlined />
            </IconButton>
            <Typography
              variant="body2"
              sx={{
                minWidth: 120,
                textAlign: 'center',
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {formatRangeLabel(period, range)}
            </Typography>
            <IconButton
              size="small"
              disabled={offset <= 0}
              onClick={() => setOffset((prev) => Math.max(0, prev - 1))}
            >
              <ChevronRightOutlined />
            </IconButton>
            {offset > 0 && (
              <Button
                size="small"
                variant="text"
                startIcon={<TodayOutlined />}
                onClick={() => setOffset(0)}
              >
                {msg.traffic.today}
              </Button>
            )}
          </Stack>
        </Stack>

        <Grid container spacing={2} columns={{ xs: 12, md: 12 }}>
          <Grid size={{ xs: 12, md: 5 }}>
            <OverviewChart result={result} />
          </Grid>
          <Grid size={{ xs: 12, md: 7 }}>
            <TrendChart
              series={result.series}
              period={period}
              onSelectDay={handleOpenDay}
            />
          </Grid>
        </Grid>

        <RankList result={result} onOpenHost={setSelectedHost} />
      </Stack>

      <HostDetailDialog
        host={selectedHost}
        start={startKey}
        end={endKey}
        period={period}
        onClose={() => setSelectedHost(null)}
      />

      <TrafficSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onUpdated={() => void loadData(false)}
      />
    </BasePage>
  )
}

export default TrafficStatsPage
