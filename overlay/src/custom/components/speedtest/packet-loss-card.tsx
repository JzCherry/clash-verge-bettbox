import {
  NetworkCheckOutlined,
  PlayArrowRounded,
  StopRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  Grid,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  type PacketLossGrade,
  type PacketLossState,
  type PacketLossTarget,
  type PacketSample,
  cancelPacketLossTest,
  fetchPacketLossStatus,
  startPacketLossTest,
  subscribePacketLossStream,
} from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

interface PacketLossCardProps {
  proxy: string
  outboundLabel: string
  speedTestRunning: boolean
}

const DEFAULT_PL_STATE: PacketLossState = {
  run_id: 0,
  running: false,
  phase: 'done',
  progress: 0,
  direct: false,
  mode: '',
  fallback: false,
  target: '',
  count: 50,
  interval_ms: 80,
  timeout_ms: 1500,
  sent: 0,
  received: 0,
  lost: 0,
  out_of_order: 0,
  duplicate: 0,
  loss_rate: 0,
  min_rtt: 0,
  avg_rtt: 0,
  max_rtt: 0,
  p95_rtt: 0,
  jitter: 0,
  packets: [],
  error: '',
}

const PACKET_PRESETS = [30, 50, 100] as const

function fmtMs(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '-'
  return val < 10 ? val.toFixed(1) : String(Math.round(val))
}

function fmtTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_m, k) => String(vars[k] ?? ''))
}

function gradeColor(grade?: PacketLossGrade | ''): 'success' | 'primary' | 'warning' | 'error' {
  switch (grade) {
    case 'excellent':
      return 'success'
    case 'good':
      return 'primary'
    case 'fair':
      return 'warning'
    default:
      return 'error'
  }
}

export const PacketLossCard = ({
  proxy,
  outboundLabel,
  speedTestRunning,
}: PacketLossCardProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [count, setCount] = useState<number>(50)
  const [target, setTarget] = useState<PacketLossTarget>('auto')
  const [state, setState] = useState<PacketLossState>(DEFAULT_PL_STATE)
  const [hoveredPacket, setHoveredPacket] = useState<PacketSample | null>(null)
  const [requestErr, setRequestErr] = useState<string | null>(null)

  const applyState = useCallback((next: PacketLossState) => {
    setState(next)
  }, [])

  useEffect(() => {
    let active = true
    void fetchPacketLossStatus()
      .then((res) => {
        if (active && res) applyState(res)
      })
      .catch(() => {})

    const unsubscribe = subscribePacketLossStream(
      (next) => {
        if (active) applyState(next)
      },
      () => {
        // SSE 短暂中断保持最后状态
      },
    )

    return () => {
      active = false
      unsubscribe()
    }
  }, [applyState])

  const handleStartOrStop = async () => {
    setRequestErr(null)
    if (state.running) {
      try {
        await cancelPacketLossTest()
      } catch (err) {
        setRequestErr(err instanceof Error ? err.message : String(err))
      }
      return
    }
    setHoveredPacket(null)
    try {
      const res = await startPacketLossTest({
        proxy,
        count,
        interval_ms: count >= 100 ? 60 : 80,
        timeout_ms: 1500,
        target,
      })
      applyState(res.state)
    } catch (err) {
      setRequestErr(err instanceof Error ? err.message : String(err))
    }
  }

  const hasResult = state.sent > 0 || state.running
  const highThreshold = useMemo(
    () => (state.avg_rtt > 0 ? Math.max(state.avg_rtt * 2, state.avg_rtt + 80) : 250),
    [state.avg_rtt],
  )
  const scaleMaxRtt = useMemo(() => {
    let m = 0
    for (const p of state.packets) {
      if ((p.status === 'ok' || p.status === 'ooo') && p.rtt > m) {
        m = p.rtt
      }
    }
    return Math.max(m, 40)
  }, [state.packets])

  const gradeLabel = useMemo(() => {
    switch (state.grade) {
      case 'excellent':
        return msg.speedtest.plGradeExcellent
      case 'good':
        return msg.speedtest.plGradeGood
      case 'fair':
        return msg.speedtest.plGradeFair
      case 'poor':
        return msg.speedtest.plGradePoor
      default:
        return ''
    }
  }, [state.grade, msg])

  const lossColor = useMemo(() => {
    if (!hasResult || state.sent === 0) return 'text.primary'
    if (state.loss_rate === 0) return 'success.main'
    if (state.loss_rate <= 2) return 'warning.main'
    return 'error.main'
  }, [hasResult, state.sent, state.loss_rate])

  const errorBanner = useMemo(() => {
    if (requestErr) return requestErr
    if (!state.error) return null
    switch (state.error) {
      case 'rejected':
        return msg.speedtest.errRejected
      case 'timeout':
        return msg.speedtest.errTimeout
      case 'cancelled':
        return msg.speedtest.errCancelled
      default:
        return msg.speedtest.errUnavailable
    }
  }, [requestErr, state.error, msg])

  const hoveredLabel = useMemo(() => {
    if (!hoveredPacket) return ''
    if (hoveredPacket.status === 'lost') {
      return `#${hoveredPacket.seq} · ${msg.speedtest.plPacketLost}`
    }
    if (hoveredPacket.status === 'pending') {
      return `#${hoveredPacket.seq} · ${msg.speedtest.plPacketPending}`
    }
    if (hoveredPacket.status === 'ooo') {
      return `#${hoveredPacket.seq} · ${hoveredPacket.rtt.toFixed(1)} ms · ${msg.speedtest.plPacketOoo}`
    }
    const isHigh = hoveredPacket.rtt > highThreshold
    return `#${hoveredPacket.seq} · ${hoveredPacket.rtt.toFixed(1)} ms · ${isHigh ? msg.speedtest.plPacketHigh : msg.speedtest.plPacketOk}`
  }, [hoveredPacket, msg, highThreshold])

  const fallbackText =
    state.fallback_reason === 'udp_unsupported'
      ? msg.speedtest.plFallbackUnsupportedTip
      : msg.speedtest.plFallbackUnreachableTip

  const presetLabel = (n: number) => {
    if (n === 30) return msg.speedtest.plPresetQuick
    if (n === 100) return msg.speedtest.plPresetDeep
    return msg.speedtest.plPresetStandard
  }

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={1.5}>
          {/* 头部操作栏 */}
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.25}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, flexWrap: 'wrap' }}>
              <NetworkCheckOutlined color="primary" fontSize="small" />
              <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                {msg.speedtest.plTitle}
              </Typography>
              {!state.running && gradeLabel && (
                <Chip
                  size="small"
                  color={gradeColor(state.grade)}
                  label={gradeLabel}
                  sx={{ height: 20, fontSize: 11, fontWeight: 600 }}
                />
              )}
              {state.mode && (
                <Chip
                  size="small"
                  variant="outlined"
                  color={state.mode === 'udp' ? 'info' : 'warning'}
                  label={
                    state.mode === 'udp'
                      ? msg.speedtest.plModeUDP
                      : msg.speedtest.plModeHTTPFallback
                  }
                  sx={{ height: 20, fontSize: 10.5 }}
                />
              )}
            </Stack>

            <Stack
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', flexWrap: 'wrap', justifyContent: { sm: 'flex-end' } }}
            >
              <ToggleButtonGroup
                size="small"
                exclusive
                value={count}
                disabled={state.running}
                onChange={(_e, val: number | null) => {
                  if (val) setCount(val)
                }}
                sx={{ height: 30 }}
              >
                {PACKET_PRESETS.map((n) => (
                  <ToggleButton
                    key={n}
                    value={n}
                    sx={{ px: 1.1, py: 0, fontSize: 11.5, textTransform: 'none' }}
                  >
                    {presetLabel(n)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>

              <FormControl size="small" sx={{ minWidth: 112 }}>
                <Select
                  value={target}
                  disabled={state.running}
                  onChange={(e) => setTarget(e.target.value as PacketLossTarget)}
                  sx={{ height: 30, fontSize: 12 }}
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
                  <MenuItem value="miwifi" sx={{ fontSize: 12 }}>
                    {msg.speedtest.plTargetMiWiFi}
                  </MenuItem>
                </Select>
              </FormControl>

              <Button
                variant={state.running ? 'contained' : 'outlined'}
                color={state.running ? 'error' : 'primary'}
                size="small"
                disabled={!state.running && speedTestRunning}
                startIcon={state.running ? <StopRounded /> : <PlayArrowRounded />}
                onClick={() => void handleStartOrStop()}
                sx={{ minWidth: 108, height: 30 }}
              >
                {state.running
                  ? msg.speedtest.plStop
                  : hasResult
                    ? msg.speedtest.plAgain
                    : msg.speedtest.plStart}
              </Button>
            </Stack>
          </Stack>

          {/* 副信息行 */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', color: 'text.secondary' }}
          >
            <Typography variant="caption" color="text.secondary">
              {state.running
                ? state.phase === 'connecting'
                  ? msg.speedtest.plConnecting
                  : `${msg.speedtest.plProbing} ${state.sent}/${state.count}`
                : state.target
                  ? `${outboundLabel} → ${state.target}`
                  : msg.speedtest.plSubtitle}
            </Typography>
            {state.mapped_addr && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontVariantNumeric: 'tabular-nums' }}
              >
                · NAT: {state.mapped_addr}
              </Typography>
            )}
            {state.outbound?.chains?.length ? (
              <Typography variant="caption" color="text.secondary">
                · {state.outbound.chains.join(' → ')}
              </Typography>
            ) : null}
          </Stack>

          {speedTestRunning && !state.running && (
            <Typography variant="caption" color="warning.main">
              {msg.speedtest.plBusyTip}
            </Typography>
          )}

          {state.running && (
            <LinearProgress
              variant={state.phase === 'connecting' ? 'indeterminate' : 'determinate'}
              value={Math.min(100, Math.max(0, Math.round((state.progress || 0) * 100)))}
              sx={{ height: 4, borderRadius: 2 }}
            />
          )}

          {errorBanner && (
            <Alert severity={state.error === 'cancelled' ? 'info' : 'warning'} sx={{ py: 0.25 }}>
              {errorBanner}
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

          {state.fallback && !state.error && (
            <Alert severity="info" sx={{ py: 0.25 }}>
              <Typography variant="caption">{fallbackText}</Typography>
            </Alert>
          )}

          {!hasResult ? (
            <Box
              sx={{
                py: 2,
                px: 2,
                borderRadius: 1.75,
                bgcolor: alpha(theme.palette.text.primary, isDark ? 0.04 : 0.025),
                border: '1px dashed',
                borderColor: 'divider',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {msg.speedtest.plIdleHint}
              </Typography>
            </Box>
          ) : (
            <>
              {/* 4 项核心指标 */}
              <Grid container spacing={1.25} columns={{ xs: 12, sm: 12 }}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 1.75,
                      bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      height: '100%',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {msg.speedtest.plLossRate}
                    </Typography>
                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 800,
                        lineHeight: 1.25,
                        color: lossColor,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {state.sent > 0 ? `${state.loss_rate.toFixed(1)}%` : '-'}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                    >
                      {fmtTemplate(msg.speedtest.plSentLostFmt, {
                        rx: state.received,
                        tx: state.sent,
                        lost: state.lost,
                      })}
                      {state.out_of_order > 0
                        ? ` · ${fmtTemplate(msg.speedtest.plOutOfOrder, { n: state.out_of_order })}`
                        : ''}
                    </Typography>
                  </Box>
                </Grid>

                <Grid size={{ xs: 6, sm: 3 }}>
                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 1.75,
                      bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      height: '100%',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {msg.speedtest.plAvgRtt}
                    </Typography>
                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 700,
                        lineHeight: 1.25,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {state.avg_rtt > 0 ? `${fmtMs(state.avg_rtt)} ms` : '-'}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                    >
                      {fmtTemplate(msg.speedtest.plMinMaxFmt, {
                        min: fmtMs(state.min_rtt),
                        max: fmtMs(state.max_rtt),
                      })}
                    </Typography>
                  </Box>
                </Grid>

                <Grid size={{ xs: 6, sm: 3 }}>
                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 1.75,
                      bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      height: '100%',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {msg.speedtest.plP95Rtt}
                    </Typography>
                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 700,
                        lineHeight: 1.25,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {state.p95_rtt > 0 ? `${fmtMs(state.p95_rtt)} ms` : '-'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                      {msg.speedtest.plP95Desc}
                    </Typography>
                  </Box>
                </Grid>

                <Grid size={{ xs: 6, sm: 3 }}>
                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 1.75,
                      bgcolor: alpha(theme.palette.text.primary, isDark ? 0.05 : 0.03),
                      height: '100%',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {msg.speedtest.plJitter}
                    </Typography>
                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 700,
                        lineHeight: 1.25,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {state.received >= 2 ? `${fmtMs(state.jitter)} ms` : '-'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 11 }}>
                      {msg.speedtest.plJitterDesc}
                    </Typography>
                  </Box>
                </Grid>
              </Grid>

              {/* 逐包状态时间线 */}
              {state.packets.length > 0 && (
                <Box
                  sx={{
                    p: 1.25,
                    borderRadius: 1.75,
                    border: 1,
                    borderColor: 'divider',
                    bgcolor: alpha(theme.palette.text.primary, isDark ? 0.03 : 0.015),
                  }}
                  onMouseLeave={() => setHoveredPacket(null)}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1, minHeight: 18 }}
                  >
                    <Typography variant="caption" sx={{ fontWeight: 600 }} color="text.secondary">
                      {msg.speedtest.plTimelineTitle}
                    </Typography>
                    <Typography
                      variant="caption"
                      color={hoveredPacket ? 'text.primary' : 'text.secondary'}
                      sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: hoveredPacket ? 600 : 400 }}
                    >
                      {hoveredLabel ||
                        (state.max_rtt > 0 ? `0 ~ ${Math.round(scaleMaxRtt)} ms` : '')}
                    </Typography>
                  </Stack>

                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'flex-end',
                      gap: state.packets.length > 60 ? '2px' : '3px',
                      height: 44,
                      width: '100%',
                    }}
                  >
                    {state.packets.map((pkt) => {
                      const isHovered = hoveredPacket?.seq === pkt.seq
                      let bg = theme.palette.action.disabledBackground
                      let heightPct = 20
                      if (pkt.status === 'lost') {
                        bg = theme.palette.error.main
                        heightPct = 100
                      } else if (pkt.status === 'ooo') {
                        bg = theme.palette.secondary.main
                        heightPct = Math.max(24, Math.min(100, (pkt.rtt / scaleMaxRtt) * 100))
                      } else if (pkt.status === 'ok') {
                        const isHigh = pkt.rtt > highThreshold
                        bg = isHigh ? theme.palette.warning.main : theme.palette.success.main
                        heightPct = Math.max(20, Math.min(100, (pkt.rtt / scaleMaxRtt) * 100))
                      }
                      return (
                        <Box
                          key={pkt.seq}
                          onMouseEnter={() => setHoveredPacket(pkt)}
                          sx={{
                            flex: 1,
                            minWidth: 2,
                            height: `${heightPct}%`,
                            borderRadius: 0.75,
                            bgcolor: bg,
                            opacity: isHovered ? 1 : pkt.status === 'pending' ? 0.45 : 0.88,
                            transform: isHovered ? 'scaleY(1.06)' : 'none',
                            transformOrigin: 'bottom',
                            transition: 'opacity 100ms ease, transform 100ms ease',
                            cursor: 'default',
                          }}
                        />
                      )
                    })}
                  </Box>

                  <Stack direction="row" spacing={1.5} sx={{ mt: 1, flexWrap: 'wrap' }}>
                    <LegendDot color={theme.palette.success.main} label={msg.speedtest.plLegendOk} />
                    <LegendDot color={theme.palette.warning.main} label={msg.speedtest.plLegendHigh} />
                    <LegendDot color={theme.palette.secondary.main} label={msg.speedtest.plLegendOoo} />
                    <LegendDot color={theme.palette.error.main} label={msg.speedtest.plLegendLost} />
                  </Stack>
                </Box>
              )}
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  )
}

const LegendDot = ({ color, label }: { color: string; label: string }) => (
  <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
    <Box sx={{ width: 8, height: 8, borderRadius: 0.5, bgcolor: color }} />
    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
      {label}
    </Typography>
  </Stack>
)
