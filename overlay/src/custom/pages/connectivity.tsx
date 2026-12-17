import {
  ArrowDownwardOutlined,
  ArrowUpwardOutlined,
  ExpandLessOutlined,
  ExpandMoreOutlined,
  PlayArrowRounded,
  RefreshOutlined,
  RestartAltOutlined,
  RouteOutlined,
  SettingsOutlined,
  SortOutlined,
  StopRounded,
  TuneOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControlLabel,
  LinearProgress,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { BasePage } from '@/components/base'
import {
  type BatchConnectivityState,
  type NodeBatchRow,
  type PlatformCategory,
  type PlatformMeta,
  type PlatformResult,
  type SingleConnectivityState,
  type UnlockStatus,
  cancelBatchConnectivity,
  cancelSingleConnectivity,
  checkConnectivityOnce,
  fetchBatchConnectivityStatus,
  fetchConnectivityPlatforms,
  fetchSingleConnectivityStatus,
  startBatchConnectivity,
  startSingleConnectivity,
  subscribeBatchConnectivityStream,
  subscribeSingleConnectivityStream,
} from '@/custom/api/connectivity'
import { type OutboundsSnapshot, fetchOutbounds } from '@/custom/api/speedtest'
import { BatchSetupDialog } from '@/custom/components/connectivity/batch-dialog'
import { TargetsManageDialog } from '@/custom/components/connectivity/targets-dialog'
import { FlagEmoji } from '@/custom/components/flag-icon'
import { PlatformIcon } from '@/custom/components/platform-icon'
import { OutboundPickerDialog } from '@/custom/components/speedtest/outbound-picker'
import { useCustomMessages } from '@/custom/i18n'

type ModeTab = 'single' | 'batch'
type CategoryFilter = 'all' | PlatformCategory
type SingleSortMode = 'default' | 'status' | 'latency'
type BatchSortMode = 'default' | 'total' | 'name' | 'platforms'
type SortDir = 'desc' | 'asc'

const DEFAULT_BATCH_PLATFORMS = ['openai', 'claude', 'gemini', 'netflix', 'disney', 'youtube']

const STATUS_SCORE: Record<UnlockStatus, number> = {
  unlocked: 4,
  originals: 3,
  restricted: 2,
  unsupported: 1,
  failed: 0,
  pending: -1,
}

function isPassedStatus(status?: UnlockStatus): boolean {
  return status === 'unlocked' || status === 'originals'
}

function statusScore(res?: PlatformResult): number {
  if (!res) return -1
  return STATUS_SCORE[res.status] ?? -1
}

function statusColor(
  status: UnlockStatus,
): 'success' | 'info' | 'warning' | 'error' | 'default' {
  switch (status) {
    case 'unlocked':
      return 'success'
    case 'originals':
      return 'info'
    case 'restricted':
      return 'warning'
    case 'unsupported':
    case 'failed':
      return 'error'
    default:
      return 'default'
  }
}

function statusAccentColor(status: UnlockStatus): string {
  switch (status) {
    case 'unlocked':
      return 'success.main'
    case 'originals':
      return 'info.main'
    case 'restricted':
      return 'warning.main'
    case 'unsupported':
    case 'failed':
      return 'error.main'
    default:
      return 'divider'
  }
}

function statusLabel(
  status: UnlockStatus,
  msg: ReturnType<typeof useCustomMessages>,
): string {
  switch (status) {
    case 'unlocked':
      return msg.connectivity.statusUnlocked
    case 'originals':
      return msg.connectivity.statusOriginals
    case 'restricted':
      return msg.connectivity.statusRestricted
    case 'unsupported':
      return msg.connectivity.statusUnsupported
    case 'failed':
      return msg.connectivity.statusFailed
    default:
      return msg.connectivity.statusPending
  }
}

export const ConnectivityPage = () => {
  const theme = useTheme()
  const msg = useCustomMessages()

  const [mode, setMode] = useState<ModeTab>('single')
  const [platforms, setPlatforms] = useState<PlatformMeta[]>([])
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [singleSort, setSingleSort] = useState<SingleSortMode>('default')
  const [selectedProxy, setSelectedProxy] = useState('')
  const [outbounds, setOutbounds] = useState<OutboundsSnapshot | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [targetsManageOpen, setTargetsManageOpen] = useState(false)

  const [singleState, setSingleState] = useState<SingleConnectivityState>({
    run_id: 0,
    running: false,
    proxy: '',
    total: 0,
    completed: 0,
    results: [],
  })

  const [batchSetupOpen, setBatchSetupOpen] = useState(false)
  const [batchProxies, setBatchProxies] = useState<string[]>([])
  const [batchPlatforms, setBatchPlatforms] = useState<string[]>(DEFAULT_BATCH_PLATFORMS)
  const [onlyUnlocked, setOnlyUnlocked] = useState(false)
  const [batchSortMode, setBatchSortMode] = useState<BatchSortMode>('default')
  const [sortPlatforms, setSortPlatforms] = useState<string[]>([])
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [platformSortOpen, setPlatformSortOpen] = useState(false)
  const [batchState, setBatchState] = useState<BatchConnectivityState>({
    run_id: 0,
    running: false,
    total_nodes: 0,
    completed_nodes: 0,
    platforms: [],
    rows: [],
  })
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const refreshOutbounds = useCallback(() => {
    void fetchOutbounds()
      .then((snap) => setOutbounds(snap))
      .catch(() => {})
  }, [])

  const syncBatchPlatforms = useCallback((nextAll: PlatformMeta[]) => {
    const enabledIds = nextAll.filter((p) => p.enabled).map((p) => p.id)
    const enabledSet = new Set(enabledIds)
    setBatchPlatforms((prev) => {
      const filtered = prev.filter((id) => enabledSet.has(id))
      if (filtered.length > 0) return filtered
      const fallback = DEFAULT_BATCH_PLATFORMS.filter((id) => enabledSet.has(id))
      return fallback.length > 0 ? fallback : enabledIds.slice(0, 6)
    })
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([
      fetchConnectivityPlatforms(),
      fetchSingleConnectivityStatus(),
      fetchBatchConnectivityStatus(),
      fetchOutbounds(),
    ])
      .then(([platRes, singleRes, batchRes, outboundsRes]) => {
        if (!active) return
        const list = platRes.platforms ?? []
        setPlatforms(list)
        syncBatchPlatforms(list)
        setSingleState(singleRes)
        setBatchState(batchRes)
        setOutbounds(outboundsRes)
      })
      .catch((err) => {
        if (active) setErrMsg(err instanceof Error ? err.message : String(err))
      })

    const unsubSingle = subscribeSingleConnectivityStream((st) => {
      if (active) setSingleState(st)
    })
    const unsubBatch = subscribeBatchConnectivityStream((st) => {
      if (active) setBatchState(st)
    })

    return () => {
      active = false
      unsubSingle()
      unsubBatch()
    }
  }, [syncBatchPlatforms])

  // 当批量测试平台集合变化时，过滤出当前有效的排序字段
  const activeSortPlatforms = useMemo(() => {
    const valid = new Set(batchState.platforms)
    return sortPlatforms.filter((id) => valid.has(id))
  }, [sortPlatforms, batchState.platforms])

  const singleResultsByID = useMemo(() => {
    const map = new Map<string, PlatformResult>()
    for (const item of singleState.results) {
      map.set(item.platform_id, item)
    }
    return map
  }, [singleState.results])

  const enabledPlatforms = useMemo(() => platforms.filter((p) => p.enabled), [platforms])

  const platformByID = useMemo(() => {
    const m = new Map<string, PlatformMeta>()
    for (const p of platforms) {
      m.set(p.id, p)
    }
    return m
  }, [platforms])

  const visiblePlatforms = useMemo(() => {
    const base =
      category === 'all'
        ? enabledPlatforms
        : enabledPlatforms.filter((p) => p.category === category)
    if (singleSort === 'default') return base
    const copy = [...base]
    copy.sort((a, b) => {
      const ra = singleResultsByID.get(a.id)
      const rb = singleResultsByID.get(b.id)
      if (singleSort === 'status') {
        const diff = statusScore(rb) - statusScore(ra)
        if (diff !== 0) return diff
        const la = ra && ra.latency_ms > 0 ? ra.latency_ms : Number.MAX_SAFE_INTEGER
        const lb = rb && rb.latency_ms > 0 ? rb.latency_ms : Number.MAX_SAFE_INTEGER
        return la - lb
      }
      const la = ra && ra.latency_ms > 0 ? ra.latency_ms : Number.MAX_SAFE_INTEGER
      const lb = rb && rb.latency_ms > 0 ? rb.latency_ms : Number.MAX_SAFE_INTEGER
      if (la !== lb) return la - lb
      return statusScore(rb) - statusScore(ra)
    })
    return copy
  }, [enabledPlatforms, category, singleSort, singleResultsByID])

  const singleSummary = useMemo(() => {
    let tested = 0
    let passed = 0
    const byCat: Record<PlatformCategory, { passed: number; tested: number; total: number }> = {
      ai: { passed: 0, tested: 0, total: 0 },
      streaming: { passed: 0, tested: 0, total: 0 },
      service: { passed: 0, tested: 0, total: 0 },
      cn_hk: { passed: 0, tested: 0, total: 0 },
    }
    for (const p of enabledPlatforms) {
      byCat[p.category].total++
      const r = singleResultsByID.get(p.id)
      if (r && r.status !== 'pending') {
        tested++
        byCat[p.category].tested++
        if (isPassedStatus(r.status)) {
          passed++
          byCat[p.category].passed++
        }
      }
    }
    const rate = tested > 0 ? Math.round((passed / tested) * 100) : 0
    return { tested, passed, total: enabledPlatforms.length, rate, byCat }
  }, [enabledPlatforms, singleResultsByID])

  const handleSingleStartOrStop = async () => {
    setErrMsg(null)
    try {
      if (singleState.running) {
        await cancelSingleConnectivity()
        return
      }
      const targetIds = visiblePlatforms.map((p) => p.id)
      const res = await startSingleConnectivity(selectedProxy, targetIds)
      setSingleState(res.state)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleRetestOne = useCallback(
    async (platformId: string) => {
      if (singleState.running) return
      setErrMsg(null)
      setSingleState((prev) => ({
        ...prev,
        results: prev.results.some((r) => r.platform_id === platformId)
          ? prev.results.map((r) =>
              r.platform_id === platformId ? { ...r, status: 'pending' } : r,
            )
          : [
              ...prev.results,
              {
                platform_id: platformId,
                name: platforms.find((p) => p.id === platformId)?.name ?? platformId,
                category: platforms.find((p) => p.id === platformId)?.category ?? 'service',
                status: 'pending',
                latency_ms: 0,
              },
            ],
      }))
      try {
        const res = await checkConnectivityOnce(selectedProxy, [platformId])
        const updated = res.results?.[0]
        if (!updated) {
          throw new Error(res.error || 'empty connectivity result')
        }
        setSingleState((prev) => ({
          ...prev,
          results: prev.results.map((r) => (r.platform_id === platformId ? updated : r)),
        }))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setErrMsg(message)
        setSingleState((prev) => ({
          ...prev,
          results: prev.results.map((r) =>
            r.platform_id === platformId ? { ...r, status: 'failed', detail: message } : r,
          ),
        }))
      }
    },
    [singleState.running, selectedProxy, platforms],
  )

  const handleBatchStartOrStop = async () => {
    setErrMsg(null)
    try {
      if (batchState.running) {
        await cancelBatchConnectivity()
        return
      }
      if (batchProxies.length === 0) {
        setBatchSetupOpen(true)
        return
      }
      const res = await startBatchConnectivity({
        proxies: batchProxies,
        platforms: batchPlatforms,
        concurrency: 4,
      })
      setBatchState(res.state)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    }
  }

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

  const platformNameByID = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of platforms) {
      m.set(p.id, p.name)
    }
    return m
  }, [platforms])

  const rowStatsMap = useMemo(() => {
    const m = new Map<string, { passed: number; tested: number; total: number; rate: number }>()
    const total = batchState.platforms.length
    for (const row of batchState.rows) {
      let passed = 0
      let tested = 0
      for (const pid of batchState.platforms) {
        const cell = row.results[pid]
        if (cell && cell.status !== 'pending') {
          tested++
          if (isPassedStatus(cell.status)) passed++
        }
      }
      const denom = tested > 0 ? tested : total
      const rate = denom > 0 ? Math.round((passed / denom) * 100) : 0
      m.set(row.proxy, { passed, tested, total, rate })
    }
    return m
  }, [batchState.rows, batchState.platforms])

  const platformStatsMap = useMemo(() => {
    const m = new Map<
      string,
      { passed: number; tested: number; total: number; rate: number }
    >()
    const totalNodes = batchState.rows.length
    for (const pid of batchState.platforms) {
      let passed = 0
      let tested = 0
      for (const row of batchState.rows) {
        const cell = row.results[pid]
        if (cell && cell.status !== 'pending') {
          tested++
          if (isPassedStatus(cell.status)) passed++
        }
      }
      const denom = tested > 0 ? tested : totalNodes
      const rate = denom > 0 ? Math.round((passed / denom) * 100) : 0
      m.set(pid, { passed, tested, total: totalNodes, rate })
    }
    return m
  }, [batchState.rows, batchState.platforms])

  const toggleSortPlatform = (pid: string) => {
    setBatchSortMode('platforms')
    setSortPlatforms((prev) => {
      if (prev.includes(pid)) {
        const next = prev.filter((item) => item !== pid)
        if (next.length === 0) {
          setBatchSortMode('default')
        }
        return next
      }
      return [...prev, pid]
    })
  }

  const handleHeaderSortPlatform = (pid: string) => {
    if (batchSortMode === 'platforms' && sortPlatforms.length === 1 && sortPlatforms[0] === pid) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
      return
    }
    setBatchSortMode('platforms')
    setSortPlatforms([pid])
    setSortDir('desc')
  }

  const resetBatchSort = () => {
    setBatchSortMode('default')
    setSortPlatforms([])
    setSortDir('desc')
  }

  const sortedBatchRows = useMemo(() => {
    const base = onlyUnlocked
      ? batchState.rows.filter((row) =>
          Object.values(row.results).some((r) => isPassedStatus(r.status)),
        )
      : batchState.rows

    if (
      batchSortMode === 'default' ||
      (batchSortMode === 'platforms' && activeSortPlatforms.length === 0)
    ) {
      return base
    }

    const dir = sortDir === 'desc' ? 1 : -1
    const countPassed = (row: NodeBatchRow) => rowStatsMap.get(row.proxy)?.passed ?? 0
    const avgLatency = (row: NodeBatchRow, pids: string[]) => {
      let sum = 0
      let count = 0
      for (const pid of pids) {
        const lat = row.results[pid]?.latency_ms ?? 0
        if (lat > 0) {
          sum += lat
          count++
        }
      }
      return count > 0 ? sum / count : Number.MAX_SAFE_INTEGER
    }

    const copy = [...base]
    copy.sort((a, b) => {
      if (batchSortMode === 'name') {
        return a.proxy.localeCompare(b.proxy) * (sortDir === 'asc' ? 1 : -1)
      }
      if (batchSortMode === 'total') {
        const diff = (countPassed(b) - countPassed(a)) * dir
        if (diff !== 0) return diff
        const latDiff =
          avgLatency(a, batchState.platforms) - avgLatency(b, batchState.platforms)
        if (latDiff !== 0) return latDiff
        return a.proxy.localeCompare(b.proxy)
      }
      // 按手动选择的测试项目先后顺序组合排序
      for (const pid of activeSortPlatforms) {
        const sa = statusScore(a.results[pid])
        const sb = statusScore(b.results[pid])
        if (sa !== sb) {
          return (sb - sa) * dir
        }
      }
      const totalDiff = (countPassed(b) - countPassed(a)) * dir
      if (totalDiff !== 0) return totalDiff
      const latDiff = avgLatency(a, activeSortPlatforms) - avgLatency(b, activeSortPlatforms)
      if (latDiff !== 0) return latDiff
      return a.proxy.localeCompare(b.proxy)
    })
    return copy
  }, [
    batchState.rows,
    batchState.platforms,
    onlyUnlocked,
    batchSortMode,
    activeSortPlatforms,
    sortDir,
    rowStatsMap,
  ])

  const catLabels: Array<[PlatformCategory, string]> = [
    ['ai', msg.connectivity.catAI],
    ['streaming', msg.connectivity.catStreaming],
    ['service', msg.connectivity.catService],
    ['cn_hk', msg.connectivity.catCNHK],
  ]

  return (
    <BasePage title={msg.connectivity.title}>
      <Stack spacing={2} sx={{ pb: 2 }}>
        {errMsg && <Alert severity="error">{errMsg}</Alert>}

        <Stack
          direction="row"
          spacing={1}
          sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Tabs value={mode} onChange={(_e, next: ModeTab) => setMode(next)}>
            <Tab value="single" label={msg.connectivity.singleTab} />
            <Tab value="batch" label={msg.connectivity.batchTab} />
          </Tabs>

          <Button
            size="small"
            variant="outlined"
            startIcon={<TuneOutlined />}
            disabled={singleState.running || batchState.running}
            onClick={() => setTargetsManageOpen(true)}
          >
            {msg.connectivity.manageTargetsBtn} ({enabledPlatforms.length}/{platforms.length})
          </Button>
        </Stack>

        {mode === 'single' ? (
          <Stack spacing={2}>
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
                      clickable={!singleState.running}
                      onClick={() => !singleState.running && setPickerOpen(true)}
                    />
                  </Stack>

                  <Button
                    variant="contained"
                    color={singleState.running ? 'error' : 'primary'}
                    disabled={!singleState.running && visiblePlatforms.length === 0}
                    startIcon={singleState.running ? <StopRounded /> : <PlayArrowRounded />}
                    onClick={() => void handleSingleStartOrStop()}
                  >
                    {singleState.running
                      ? `${msg.connectivity.stopCheck} (${singleState.completed}/${singleState.total})`
                      : msg.connectivity.startCheck}
                  </Button>
                </Stack>

                <Stack
                  direction={{ xs: 'column', md: 'row' }}
                  spacing={1}
                  sx={{ mt: 1.5, justifyContent: 'space-between', alignItems: { md: 'center' } }}
                >
                  <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                    {(
                      [
                        ['all', msg.connectivity.allCategories],
                        ['ai', msg.connectivity.catAI],
                        ['streaming', msg.connectivity.catStreaming],
                        ['service', msg.connectivity.catService],
                        ['cn_hk', msg.connectivity.catCNHK],
                      ] as const
                    ).map(([catKey, label]) => (
                      <Chip
                        key={catKey}
                        size="small"
                        label={label}
                        color={category === catKey ? 'primary' : 'default'}
                        variant={category === catKey ? 'filled' : 'outlined'}
                        onClick={() => setCategory(catKey)}
                      />
                    ))}
                  </Stack>

                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <SortOutlined fontSize="small" color="action" />
                    {(
                      [
                        ['default', msg.connectivity.sortDefault],
                        ['status', msg.connectivity.sortStatus],
                        ['latency', msg.connectivity.sortLatency],
                      ] as const
                    ).map(([sortKey, label]) => (
                      <Chip
                        key={sortKey}
                        size="small"
                        label={label}
                        color={singleSort === sortKey ? 'secondary' : 'default'}
                        variant={singleSort === sortKey ? 'filled' : 'outlined'}
                        onClick={() => setSingleSort(sortKey)}
                      />
                    ))}
                  </Stack>
                </Stack>
              </CardContent>
            </Card>

            {singleSummary.tested > 0 && (
              <Card variant="outlined">
                <CardContent sx={{ py: '10px !important' }}>
                  <Stack
                    direction="row"
                    spacing={1.5}
                    sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}
                  >
                    <Chip
                      size="small"
                      color={singleSummary.rate >= 70 ? 'success' : 'primary'}
                      label={`${msg.connectivity.passedCount} ${singleSummary.passed}/${singleSummary.tested} · ${msg.connectivity.passRate} ${singleSummary.rate}%`}
                      sx={{ fontWeight: 700 }}
                    />
                    {catLabels.map(([catKey, catName]) => {
                      const info = singleSummary.byCat[catKey]
                      if (info.tested === 0) return null
                      const r = Math.round((info.passed / info.tested) * 100)
                      return (
                        <Chip
                          key={catKey}
                          size="small"
                          variant="outlined"
                          label={`${catName}: ${info.passed}/${info.tested} (${r}%)`}
                        />
                      )
                    })}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {singleState.running && singleState.total > 0 && (
              <LinearProgress
                variant="determinate"
                value={Math.round((singleState.completed / singleState.total) * 100)}
                sx={{ height: 5, borderRadius: 3 }}
              />
            )}

            {enabledPlatforms.length === 0 ? (
              <Alert
                severity="info"
                action={
                  <Button size="small" onClick={() => setTargetsManageOpen(true)}>
                    {msg.connectivity.manageTargetsBtn}
                  </Button>
                }
              >
                {msg.connectivity.manageTargetsNoEnabledTip}
              </Alert>
            ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
                gap: 1.25,
              }}
            >
              {visiblePlatforms.map((plat) => {
                const res = singleResultsByID.get(plat.id)
                const st: UnlockStatus = res?.status ?? 'pending'
                return (
                  <Tooltip key={plat.id} title={msg.connectivity.retestOne} arrow>
                    <Card
                      variant="outlined"
                      onClick={() => void handleRetestOne(plat.id)}
                      sx={{
                        cursor: singleState.running ? 'default' : 'pointer',
                        borderLeftWidth: 3,
                        borderLeftColor: statusAccentColor(st),
                        transition: 'all 0.15s ease',
                        '& .retest-hint-icon': {
                          opacity: singleState.running ? 0 : 0.35,
                          transition: 'opacity 0.15s ease',
                        },
                        '&:hover': {
                          borderColor: singleState.running ? 'divider' : 'primary.main',
                          borderLeftColor: statusAccentColor(st),
                          boxShadow: singleState.running ? 'none' : 1,
                        },
                        '&:hover .retest-hint-icon': {
                          opacity: singleState.running ? 0 : 0.9,
                        },
                      }}
                    >
                      <CardContent sx={{ py: '12px !important' }}>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ justifyContent: 'space-between', alignItems: 'center' }}
                        >
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{ alignItems: 'center', minWidth: 0 }}
                          >
                            <Box
                              sx={{
                                width: 30,
                                height: 30,
                                borderRadius: 1.5,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                                bgcolor:
                                  theme.palette.mode === 'dark'
                                    ? 'rgba(255, 255, 255, 0.08)'
                                    : 'rgba(0, 0, 0, 0.04)',
                                color: 'text.primary',
                              }}
                            >
                              <PlatformIcon platformId={plat.id} url={plat.url} size={20} />
                            </Box>
                            <Typography
                              variant="subtitle2"
                              sx={{
                                fontWeight: 600,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {plat.name}
                            </Typography>
                          </Stack>
                          <Chip
                            size="small"
                            color={statusColor(st)}
                            variant={st === 'pending' ? 'outlined' : 'filled'}
                            label={statusLabel(st, msg)}
                            sx={{ height: 22, fontSize: 11, flexShrink: 0 }}
                          />
                        </Stack>

                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ justifyContent: 'space-between', alignItems: 'center', mt: 1, minWidth: 0 }}
                        >
                          <Tooltip title={res?.detail || ''} arrow>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              noWrap
                              sx={{ minWidth: 0, flex: 1 }}
                            >
                              {res?.region ? (
                                <>
                                  <FlagEmoji code={res.region} /> {res.region}
                                </>
                              ) : (
                                '-'
                              )}
                              {res?.detail ? ` · ${res.detail}` : ''}
                            </Typography>
                          </Tooltip>
                          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              sx={{ fontVariantNumeric: 'tabular-nums' }}
                            >
                              {res && res.latency_ms > 0 ? `${res.latency_ms} ms` : ''}
                            </Typography>
                            {!singleState.running && (
                              <RefreshOutlined
                                className="retest-hint-icon"
                                sx={{ fontSize: 14, color: 'text.secondary' }}
                              />
                            )}
                          </Stack>
                        </Stack>
                      </CardContent>
                    </Card>
                  </Tooltip>
                )
              })}
            </Box>
            )}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Card variant="outlined">
              <CardContent sx={{ py: '12px !important' }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1.5}
                  sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                >
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button
                      variant="outlined"
                      startIcon={<SettingsOutlined />}
                      disabled={batchState.running}
                      onClick={() => setBatchSetupOpen(true)}
                    >
                      {msg.connectivity.batchSetupBtn} ({batchProxies.length} × {batchPlatforms.length})
                    </Button>

                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={onlyUnlocked}
                          onChange={(e) => setOnlyUnlocked(e.target.checked)}
                        />
                      }
                      label={
                        <Typography variant="body2">{msg.connectivity.batchOnlyUnlocked}</Typography>
                      }
                    />
                  </Stack>

                  <Button
                    variant="contained"
                    color={batchState.running ? 'error' : 'primary'}
                    startIcon={batchState.running ? <StopRounded /> : <PlayArrowRounded />}
                    onClick={() => void handleBatchStartOrStop()}
                  >
                    {batchState.running
                      ? `${msg.connectivity.stopCheck} (${batchState.completed_nodes}/${batchState.total_nodes})`
                      : msg.connectivity.batchStartBtn}
                  </Button>
                </Stack>
              </CardContent>
            </Card>

            {batchState.running && batchState.total_nodes > 0 && (
              <LinearProgress
                variant="determinate"
                value={Math.round((batchState.completed_nodes / batchState.total_nodes) * 100)}
                sx={{ height: 5, borderRadius: 3 }}
              />
            )}

            {batchState.rows.length > 0 && batchState.platforms.length > 0 && (
              <Card variant="outlined">
                <CardContent sx={{ py: '12px !important' }}>
                  <Stack spacing={1.25}>
                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1}
                      sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
                    >
                      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <SortOutlined fontSize="small" color="action" />
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                          {msg.connectivity.sortBy}:
                        </Typography>
                        <Chip
                          size="small"
                          label={msg.connectivity.sortDefault}
                          color={batchSortMode === 'default' ? 'primary' : 'default'}
                          variant={batchSortMode === 'default' ? 'filled' : 'outlined'}
                          onClick={resetBatchSort}
                        />
                        <Chip
                          size="small"
                          label={msg.connectivity.totalPassed}
                          color={batchSortMode === 'total' ? 'primary' : 'default'}
                          variant={batchSortMode === 'total' ? 'filled' : 'outlined'}
                          onClick={() => setBatchSortMode('total')}
                        />
                        <Chip
                          size="small"
                          label={msg.connectivity.sortName}
                          color={batchSortMode === 'name' ? 'primary' : 'default'}
                          variant={batchSortMode === 'name' ? 'filled' : 'outlined'}
                          onClick={() => setBatchSortMode('name')}
                        />
                      </Stack>

                      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <Chip
                          size="small"
                          variant={platformSortOpen || activeSortPlatforms.length > 0 ? 'filled' : 'outlined'}
                          color={activeSortPlatforms.length > 0 ? 'primary' : 'default'}
                          icon={
                            platformSortOpen || activeSortPlatforms.length > 0 ? (
                              <ExpandLessOutlined fontSize="small" />
                            ) : (
                              <ExpandMoreOutlined fontSize="small" />
                            )
                          }
                          label={`${msg.connectivity.sortByPlatformsToggle}${activeSortPlatforms.length > 0 ? ` (${activeSortPlatforms.length})` : ''}`}
                          onClick={() => setPlatformSortOpen((prev) => !prev)}
                        />
                        {batchSortMode !== 'default' && (
                          <Chip
                            size="small"
                            variant="outlined"
                            color="secondary"
                            icon={
                              sortDir === 'desc' ? (
                                <ArrowDownwardOutlined fontSize="small" />
                              ) : (
                                <ArrowUpwardOutlined fontSize="small" />
                              )
                            }
                            label={
                              sortDir === 'desc'
                                ? msg.connectivity.sortDesc
                                : msg.connectivity.sortAsc
                            }
                            onClick={() =>
                              setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                            }
                          />
                        )}
                        {(batchSortMode !== 'default' || activeSortPlatforms.length > 0) && (
                          <Button
                            size="small"
                            startIcon={<RestartAltOutlined />}
                            onClick={resetBatchSort}
                          >
                            {msg.connectivity.sortReset}
                          </Button>
                        )}
                      </Stack>
                    </Stack>

                    {(platformSortOpen || activeSortPlatforms.length > 0) && (
                      <>
                        <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                          {batchState.platforms.map((pid) => {
                            const stat = platformStatsMap.get(pid)
                            const rankIdx =
                              batchSortMode === 'platforms' ? activeSortPlatforms.indexOf(pid) : -1
                            const selected = rankIdx >= 0
                            const name = platformNameByID.get(pid) ?? pid
                            return (
                              <Chip
                                key={pid}
                                size="small"
                                color={selected ? 'primary' : 'default'}
                                variant={selected ? 'filled' : 'outlined'}
                                sx={{ height: 28 }}
                                label={
                                  <Box
                                    component="span"
                                    sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6 }}
                                  >
                                    <PlatformIcon platformId={pid} url={platformByID.get(pid)?.url} size={15} />
                                    {selected && (
                                      <Box
                                        component="span"
                                        sx={{ fontWeight: 800, fontSize: 11 }}
                                      >
                                        #{rankIdx + 1}
                                      </Box>
                                    )}
                                    <span>{name}</span>
                                    {stat && (
                                      <Box
                                        component="span"
                                        sx={{ opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}
                                      >
                                        {stat.passed}/{stat.total} ({stat.rate}%)
                                      </Box>
                                    )}
                                  </Box>
                                }
                                onClick={() => toggleSortPlatform(pid)}
                              />
                            )
                          })}
                        </Stack>

                        <Typography variant="caption" color="text.secondary">
                          {msg.connectivity.sortMultiHint}
                        </Typography>
                      </>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {sortedBatchRows.length === 0 ? (
              <Alert severity="info">{msg.connectivity.batchEmpty}</Alert>
            ) : (
              <TableContainer
                component={Card}
                variant="outlined"
                sx={{
                  maxHeight: 'calc(100vh - 300px)',
                  minHeight: 240,
                  overflow: 'auto',
                  borderRadius: 2,
                }}
              >
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell
                        onClick={() => {
                          if (batchSortMode === 'name') {
                            setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                          } else {
                            setBatchSortMode('name')
                            setSortDir('asc')
                          }
                        }}
                        sx={{
                          fontWeight: 700,
                          minWidth: 168,
                          maxWidth: 220,
                          cursor: 'pointer',
                          position: 'sticky',
                          left: 0,
                          zIndex: 4,
                          bgcolor: 'background.paper',
                          borderRight: 1,
                          borderRightColor: 'divider',
                          boxShadow: `2px 0 6px ${alpha(theme.palette.common.black, 0.06)}`,
                        }}
                      >
                        {msg.connectivity.batchNodeCol}
                      </TableCell>
                      <TableCell
                        align="center"
                        onClick={() => {
                          if (batchSortMode === 'total') {
                            setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                          } else {
                            setBatchSortMode('total')
                            setSortDir('desc')
                          }
                        }}
                        sx={{ fontWeight: 700, minWidth: 96, cursor: 'pointer' }}
                      >
                        {msg.connectivity.passRate}
                      </TableCell>
                      {batchState.platforms.map((pid) => {
                        const stat = platformStatsMap.get(pid)
                        const rankIdx =
                          batchSortMode === 'platforms' ? activeSortPlatforms.indexOf(pid) : -1
                        const active = rankIdx >= 0
                        const rateColor =
                          stat && stat.rate >= 70
                            ? 'success.main'
                            : stat && stat.rate >= 30
                              ? 'warning.main'
                              : 'text.secondary'
                        return (
                          <TableCell
                            key={pid}
                            align="center"
                            onClick={() => handleHeaderSortPlatform(pid)}
                            sx={{
                              fontWeight: 700,
                              minWidth: 118,
                              cursor: 'pointer',
                              bgcolor: active ? alpha(theme.palette.primary.main, 0.08) : undefined,
                            }}
                          >
                            <Stack spacing={0.25} sx={{ alignItems: 'center' }}>
                              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                                <PlatformIcon platformId={pid} url={platformByID.get(pid)?.url} size={16} />
                                <span>{platformNameByID.get(pid) ?? pid}</span>
                                {active && (
                                  <Typography
                                    component="span"
                                    variant="caption"
                                    color="primary"
                                    sx={{ fontWeight: 800 }}
                                  >
                                    #{rankIdx + 1}
                                    {sortDir === 'desc' ? '↓' : '↑'}
                                  </Typography>
                                )}
                              </Stack>
                              {stat && (
                                <Typography
                                  variant="caption"
                                  sx={{
                                    color: rateColor,
                                    fontSize: 11,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {stat.passed}/{stat.total} ({stat.rate}%)
                                </Typography>
                              )}
                            </Stack>
                          </TableCell>
                        )
                      })}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sortedBatchRows.map((row) => {
                      const rStat = rowStatsMap.get(row.proxy)
                      return (
                        <TableRow key={row.proxy} hover>
                          <TableCell
                            sx={{
                              fontWeight: 600,
                              minWidth: 168,
                              maxWidth: 220,
                              position: 'sticky',
                              left: 0,
                              zIndex: 2,
                              bgcolor: 'background.paper',
                              borderRight: 1,
                              borderRightColor: 'divider',
                              boxShadow: `2px 0 6px ${alpha(theme.palette.common.black, 0.06)}`,
                            }}
                          >
                            <Tooltip title={row.proxy} enterDelay={400} arrow>
                              <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                                {row.proxy}
                              </Typography>
                            </Tooltip>
                            {row.error && (
                              <Typography variant="caption" color="error" sx={{ display: 'block' }}>
                                {row.error}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="center">
                            {rStat && (
                              <Chip
                                size="small"
                                variant="outlined"
                                color={
                                  rStat.rate >= 70
                                    ? 'success'
                                    : rStat.rate >= 30
                                      ? 'warning'
                                      : 'default'
                                }
                                label={`${rStat.passed}/${rStat.total} (${rStat.rate}%)`}
                                sx={{ height: 22, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                              />
                            )}
                          </TableCell>
                          {batchState.platforms.map((pid) => {
                            const cell = row.results[pid]
                            if (!cell) {
                              return (
                                <TableCell key={pid} align="center">
                                  <Typography variant="caption" color="text.secondary">
                                    {row.done ? '-' : '...'}
                                  </Typography>
                                </TableCell>
                              )
                            }
                            const pName = platformNameByID.get(pid) ?? pid
                            const tip = (
                              <Box sx={{ p: 0.25 }}>
                                <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
                                  {pName} · {statusLabel(cell.status, msg)}
                                  {cell.region ? ` (${cell.region})` : ''}
                                </Typography>
                                {cell.latency_ms > 0 && (
                                  <Typography variant="caption" sx={{ display: 'block' }}>
                                    {msg.connectivity.latencyLabel}: {cell.latency_ms} ms
                                  </Typography>
                                )}
                                {cell.detail && (
                                  <Typography variant="caption" sx={{ display: 'block', opacity: 0.85 }}>
                                    {cell.detail}
                                  </Typography>
                                )}
                              </Box>
                            )
                            return (
                              <TableCell key={pid} align="center">
                                <Tooltip title={tip} arrow>
                                  <Chip
                                    size="small"
                                    color={statusColor(cell.status)}
                                    label={
                                      cell.region ? (
                                        <Box
                                          component="span"
                                          sx={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 0.5,
                                          }}
                                        >
                                          <FlagEmoji code={cell.region} />
                                          <span>{cell.region}</span>
                                        </Box>
                                      ) : (
                                        statusLabel(cell.status, msg)
                                      )
                                    }
                                    sx={{ height: 22, fontSize: 11 }}
                                  />
                                </Tooltip>
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        )}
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

      <BatchSetupDialog
        open={batchSetupOpen}
        platforms={enabledPlatforms}
        selectedProxies={batchProxies}
        selectedPlatforms={batchPlatforms}
        onApply={(nextProxies, nextPlatIds) => {
          setBatchProxies(nextProxies)
          setBatchPlatforms(nextPlatIds)
        }}
        onClose={() => setBatchSetupOpen(false)}
      />

      <TargetsManageDialog
        open={targetsManageOpen}
        platforms={platforms}
        onSaved={(next) => {
          setPlatforms(next)
          syncBatchPlatforms(next)
        }}
        onClose={() => setTargetsManageOpen(false)}
      />
    </BasePage>
  )
}

export default ConnectivityPage
