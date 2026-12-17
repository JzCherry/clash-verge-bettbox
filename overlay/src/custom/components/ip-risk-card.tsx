import {
  CheckRounded,
  CloseRounded,
  ContentCopyOutlined,
  LocationOnOutlined,
  RefreshOutlined,
  SecurityOutlined,
  VerifiedUserOutlined,
  VisibilityOffOutlined,
  VisibilityOutlined,
  WarningAmberOutlined,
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
  FormControlLabel,
  IconButton,
  Skeleton,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useCallback, useEffect, useRef, useState } from 'react'

import { EnhancedCard } from '@/components/home/enhanced-card'
import {
  type IPInfo,
  type RiskInfo,
  type RiskLevel,
  fetchIPAndRisk,
  refreshIPRisk,
} from '@/custom/api/ip-risk'
import { FlagEmoji } from '@/custom/components/flag-icon'
import { useCustomMessages } from '@/custom/i18n'
import { useLocalStorage } from '@/hooks/use-local-storage'

function riskLevelColor(level?: RiskLevel): 'success' | 'warning' | 'error' | 'default' {
  switch (level) {
    case 'low':
      return 'success'
    case 'medium':
      return 'warning'
    case 'high':
    case 'very_high':
      return 'error'
    default:
      return 'default'
  }
}

export const CustomIpRiskCard = () => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()
  const [masked, setMasked] = useLocalStorage('custom-ip-privacy-mask', false)
  const [autoRisk, setAutoRisk] = useLocalStorage('custom-ip-auto-risk', true)

  const [loading, setLoading] = useState(true)
  const [riskLoading, setRiskLoading] = useState(false)
  const [info, setInfo] = useState<IPInfo | null>(null)
  const [risk, setRisk] = useState<RiskInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  const load = useCallback(
    async (force = false) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetchIPAndRisk({ risk: autoRisk, force })
        if (res.error) {
          setError(res.error)
        }
        if (res.info) {
          setInfo(res.info)
        }
        setRisk(res.risk ?? null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [autoRisk],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const handleCopyIP = () => {
    if (masked || !info?.ip) return
    void navigator.clipboard?.writeText(info.ip).then(() => {
      setCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false)
        copyTimerRef.current = null
      }, 1800)
    })
  }

  const handleForceRecheckRisk = async () => {
    if (!info?.ip) return
    setRiskLoading(true)
    try {
      const res = await refreshIPRisk(info.ip, '', true)
      if (res.ok && res.risk) {
        setRisk(res.risk)
      }
    } finally {
      setRiskLoading(false)
    }
  }

  const riskLabel = formatRiskLabel(risk, msg)

  const displayIP = masked ? '10.0.0.108' : (info?.ip ?? '-')
  const displayLoc = masked
    ? msg.ipRisk.protectedMode
    : [info?.country, info?.region, info?.city].filter(Boolean).join(' · ') || '-'
  const displayASN = masked ? 'AS 166188' : info?.asn || '-'
  const displayISP = masked ? 'Protected Network' : info?.isp || info?.org || '-'

  return (
    <>
      <EnhancedCard
        title={msg.ipRisk.title}
        icon={<LocationOnOutlined />}
        iconColor="info"
        action={
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            <Tooltip title={msg.ipRisk.privacyToggle} arrow>
              <IconButton size="small" onClick={() => setMasked(!masked)}>
                {masked ? <VisibilityOffOutlined fontSize="small" /> : <VisibilityOutlined fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Tooltip title={msg.ipRisk.refresh} arrow>
              <IconButton size="small" onClick={() => void load(true)} disabled={loading}>
                <RefreshOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        }
      >
        {loading && !info ? (
          <Stack spacing={1}>
            <Skeleton variant="text" width="60%" height={28} />
            <Skeleton variant="text" width="85%" />
            <Skeleton variant="text" width="70%" />
          </Stack>
        ) : error && !info ? (
          <Alert
            severity="warning"
            action={
              <Button size="small" onClick={() => void load(true)}>
                {msg.status.refresh}
              </Button>
            }
          >
            {error}
          </Alert>
        ) : (
          <Stack spacing={1.25}>
            <Stack
              direction="row"
              spacing={1}
              sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Tooltip title={masked || !info?.ip ? '' : copied ? msg.ipRisk.copied : msg.ipRisk.copyIp} arrow>
                  <Stack
                    direction="row"
                    spacing={0.75}
                    onClick={handleCopyIP}
                    sx={{
                      alignItems: 'center',
                      cursor: !masked && info?.ip ? 'pointer' : 'default',
                      borderRadius: 1,
                      px: !masked && info?.ip ? 0.5 : 0,
                      mx: !masked && info?.ip ? -0.5 : 0,
                      '&:hover': !masked && info?.ip
                        ? { bgcolor: 'action.hover' }
                        : undefined,
                    }}
                  >
                    <Typography variant="h6" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {masked ? '🛡️ ' : info?.country_code ? <><FlagEmoji code={info.country_code} />{' '}</> : null}
                      {displayIP}
                    </Typography>
                    {!masked && info?.ip && (
                      copied ? (
                        <CheckRounded sx={{ fontSize: 15, color: 'success.main' }} />
                      ) : (
                        <ContentCopyOutlined sx={{ fontSize: 14, color: 'text.secondary', opacity: 0.7 }} />
                      )
                    )}
                  </Stack>
                </Tooltip>
              </Stack>

              {autoRisk && (
                <Chip
                  size="small"
                  clickable={Boolean(risk)}
                  onClick={() => risk && setDetailOpen(true)}
                  icon={
                    risk ? (
                      risk.level === 'low' ? (
                        <VerifiedUserOutlined fontSize="small" />
                      ) : (
                        <WarningAmberOutlined fontSize="small" />
                      )
                    ) : (
                      <SecurityOutlined fontSize="small" />
                    )
                  }
                  color={risk ? riskLevelColor(risk.level) : 'default'}
                  variant={risk ? 'filled' : 'outlined'}
                  label={
                    risk
                      ? `${riskLabel} (${risk.score})`
                      : loading
                        ? msg.ipRisk.riskChecking
                        : msg.ipRisk.riskUnavailable
                  }
                />
              )}
            </Stack>

            <Stack spacing={0.5}>
              <InfoRow label={msg.ipRisk.locationLabel} value={displayLoc} />
              <InfoRow label={msg.ipRisk.asnLabel} value={displayASN} />
              <InfoRow label={msg.ipRisk.ispLabel} value={displayISP} />
            </Stack>

            <Stack
              direction="row"
              sx={{ justifyContent: 'space-between', alignItems: 'center', pt: 0.25 }}
            >
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={autoRisk}
                    onChange={(e) => setAutoRisk(e.target.checked)}
                  />
                }
                label={
                  <Typography variant="caption" color="text.secondary">
                    {msg.ipRisk.riskAlertEnable}
                  </Typography>
                }
              />
              {info?.source && (
                <Typography variant="caption" color="text.secondary">
                  {info.source}
                </Typography>
              )}
            </Stack>
          </Stack>
        )}
      </EnhancedCard>

      <Dialog
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
      >
        <DialogTitle sx={{ py: 1.75, pr: 2 }}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
              {msg.ipRisk.riskDetailTitle}
            </Typography>
            <IconButton
              size="small"
              onClick={() => setDetailOpen(false)}
              aria-label={msg.connectivity.close}
            >
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent dividers sx={{ py: 2 }}>
          {risk && (
            <Stack spacing={1.5}>
              <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {masked ? '10.0.0.108' : risk.ip}
                </Typography>
                <Chip
                  size="small"
                  color={riskLevelColor(risk.level)}
                  label={`${msg.ipRisk.riskScore}: ${risk.score} (${riskLabel})`}
                />
              </Stack>

              <Box>
                <Box
                  sx={{
                    width: '100%',
                    height: 8,
                    borderRadius: 99,
                    bgcolor: alpha(theme.palette.text.primary, isDark ? 0.1 : 0.08),
                    overflow: 'hidden',
                  }}
                >
                  <Box
                    sx={{
                      width: `${Math.min(100, Math.max(2, risk.score))}%`,
                      height: '100%',
                      borderRadius: 99,
                      bgcolor: `${riskLevelColor(risk.level) === 'default' ? 'primary' : riskLevelColor(risk.level)}.main`,
                      transition: 'width 250ms ease',
                    }}
                  />
                </Box>
                <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 0.4 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                    0
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                    50
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                    100
                  </Typography>
                </Stack>
              </Box>

              <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', gap: 0.75 }}>
                <Chip
                  size="small"
                  variant="outlined"
                  label={risk.cached ? msg.ipRisk.cachedTag : msg.ipRisk.freshTag}
                />
                {risk.is_proxy && <Chip size="small" color="warning" label={msg.ipRisk.tagProxy} />}
                {risk.is_vpn && <Chip size="small" color="warning" label={msg.ipRisk.tagVPN} />}
                {risk.is_datacenter && (
                  <Chip size="small" color="info" label={msg.ipRisk.tagDatacenter} />
                )}
                {risk.is_tor && <Chip size="small" color="error" label={msg.ipRisk.tagTor} />}
                {!risk.is_proxy && !risk.is_vpn && !risk.is_datacenter && !risk.is_tor && (
                  <Chip size="small" color="success" variant="outlined" label={msg.ipRisk.tagClean} />
                )}
              </Stack>

              <Divider />

              <Stack spacing={0.5}>
                {risk.asn && <InfoRow label={msg.ipRisk.asnLabel} value={risk.asn} />}
                {risk.isp && <InfoRow label={msg.ipRisk.ispLabel} value={risk.isp} />}
                <InfoRow label={msg.ipRisk.sourceLabel} value={risk.source} />
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button
            startIcon={riskLoading ? <CircularProgress size={14} /> : <RefreshOutlined />}
            disabled={riskLoading}
            onClick={() => void handleForceRecheckRisk()}
          >
            {msg.ipRisk.forceRecheck}
          </Button>
          <Button onClick={() => setDetailOpen(false)}>{msg.connectivity.close}</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

function formatRiskLabel(risk: RiskInfo | null, msg: ReturnType<typeof useCustomMessages>): string {
  if (!risk) return ''
  switch (risk.level) {
    case 'low':
      return msg.ipRisk.riskLow
    case 'medium':
      return msg.ipRisk.riskMedium
    case 'high':
      return msg.ipRisk.riskHigh
    case 'very_high':
      return msg.ipRisk.riskVeryHigh
  }
}

const InfoRow = ({ label, value }: { label: string; value: string }) => (
  <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
    <Typography variant="caption" color="text.secondary" sx={{ minWidth: 52, flexShrink: 0 }}>
      {label}:
    </Typography>
    <Typography
      variant="body2"
      sx={{
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        flex: 1,
      }}
      title={value}
    >
      {value}
    </Typography>
  </Stack>
)

export default CustomIpRiskCard
