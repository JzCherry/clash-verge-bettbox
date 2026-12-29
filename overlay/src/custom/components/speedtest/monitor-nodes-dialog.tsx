import {
  CheckCircleRounded,
  CheckRounded,
  CloseRounded,
  RefreshOutlined,
  RouteOutlined,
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
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react'

import { type OutboundsSnapshot, fetchOutbounds } from '@/custom/api/speedtest'
import { useCustomMessages } from '@/custom/i18n'

export const MAX_MONITOR_NODES = 12

interface MonitorNodesDialogProps {
  open: boolean
  selected: string[]
  onApply: (proxies: string[]) => void
  onClose: () => void
}

function delayTone(delay: number): 'success.main' | 'warning.main' | 'error.main' {
  if (delay < 150) return 'success.main'
  if (delay < 350) return 'warning.main'
  return 'error.main'
}

function handleCardKeyDown(event: KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    onActivate()
  }
}

const MonitorNodesDialogBody = ({
  selected,
  onApply,
  onClose,
}: Omit<MonitorNodesDialogProps, 'open'>) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [snapshot, setSnapshot] = useState<OutboundsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<string[]>(() => Array.from(new Set(selected)).slice(0, MAX_MONITOR_NODES))
  const [keyword, setKeyword] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchOutbounds()
      setSnapshot(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void fetchOutbounds()
      .then((data) => {
        if (active) setSnapshot(data)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const draftSet = useMemo(() => new Set(draft), [draft])
  const atLimit = draft.length >= MAX_MONITOR_NODES

  const toggleTarget = (name: string) => {
    setDraft((prev) => {
      if (prev.includes(name)) return prev.filter((item) => item !== name)
      if (prev.length >= MAX_MONITOR_NODES) return prev
      return [...prev, name]
    })
  }

  const kw = keyword.trim().toLowerCase()
  const groups = useMemo(() => {
    if (!snapshot?.groups) return []
    return snapshot.groups.filter((g) => {
      if (onlySelected && !draftSet.has(g.name)) return false
      if (!kw) return true
      return g.name.toLowerCase().includes(kw) || g.now.toLowerCase().includes(kw)
    })
  }, [snapshot, kw, onlySelected, draftSet])

  const nodes = useMemo(() => {
    if (!snapshot?.nodes) return []
    return snapshot.nodes
      .filter((n) => n.name.toUpperCase() !== 'DIRECT')
      .filter((n) => {
        if (onlySelected && !draftSet.has(n.name)) return false
        if (!kw) return true
        return (
          n.name.toLowerCase().includes(kw) ||
          n.type.toLowerCase().includes(kw) ||
          (n.groups ?? []).some((g) => g.toLowerCase().includes(kw))
        )
      })
  }, [snapshot, kw, onlySelected, draftSet])

  const defaultSubtext =
    snapshot?.default_group && snapshot?.default_node
      ? `${snapshot.default_group} → ${snapshot.default_node}`
      : msg.speedtest.monNodesFollowDesc

  const cardSx = (isSelected: boolean, disabled = false) => ({
    px: 1.25,
    py: 0.9,
    borderRadius: 1.75,
    border: 1,
    borderColor: isSelected ? 'primary.main' : 'divider',
    bgcolor: isSelected
      ? alpha(theme.palette.primary.main, isDark ? 0.16 : 0.08)
      : 'background.paper',
    opacity: disabled ? 0.55 : 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
    userSelect: 'none',
    transition: 'all 0.14s ease',
    minWidth: 0,
    ...(disabled
      ? {}
      : {
          '&:hover': {
            borderColor: isSelected ? 'primary.main' : alpha(theme.palette.primary.main, 0.45),
            bgcolor: isSelected
              ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.11)
              : alpha(theme.palette.primary.main, isDark ? 0.06 : 0.03),
          },
        }),
    '&:focus-visible': {
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: 1,
    },
  })

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
            {msg.speedtest.monNodesDialogTitle}
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            <Tooltip title={msg.status.refresh} arrow>
              <span>
                <IconButton
                  size="small"
                  onClick={() => void refresh()}
                  disabled={loading}
                  aria-label={msg.status.refresh}
                >
                  {loading ? <CircularProgress size={15} /> : <RefreshOutlined fontSize="small" />}
                </IconButton>
              </span>
            </Tooltip>
            <IconButton size="small" onClick={onClose} aria-label={msg.speedtest.close}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Stack>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {msg.speedtest.monNodesDialogHint.replace('{n}', String(MAX_MONITOR_NODES))}
        </Typography>
      </DialogTitle>

      <DialogContent dividers sx={{ pt: 1.75, pb: 2, minHeight: 300 }}>
        <Stack spacing={1.5}>
          {/* 跟随默认策略组 */}
          <Box
            role="button"
            tabIndex={0}
            sx={cardSx(draft.length === 0)}
            onClick={() => setDraft([])}
            onKeyDown={(e) => handleCardKeyDown(e, () => setDraft([]))}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <RouteOutlined fontSize="small" color={draft.length === 0 ? 'primary' : 'action'} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {msg.speedtest.monTargetFollow}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                  {defaultSubtext}
                </Typography>
              </Box>
              {draft.length === 0 && <CheckCircleRounded fontSize="small" color="primary" />}
            </Stack>
          </Box>

          {/* 搜索与筛选 */}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              size="small"
              fullWidth
              placeholder={msg.speedtest.outboundSearchPlaceholder}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchOutlined fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <Chip
              size="small"
              clickable
              color={onlySelected ? 'primary' : 'default'}
              variant={onlySelected ? 'filled' : 'outlined'}
              label={`${msg.connectivity.batchOnlySelected} (${draft.length})`}
              onClick={() => setOnlySelected((v) => !v)}
              sx={{ height: 32, px: 0.5, flexShrink: 0 }}
            />
          </Stack>

          {error && (
            <Alert severity="warning" sx={{ py: 0.25 }}>
              <Typography variant="caption">{error}</Typography>
            </Alert>
          )}

          {atLimit && (
            <Alert severity="info" sx={{ py: 0.25 }}>
              <Typography variant="caption">
                {msg.speedtest.monNodesMaxFmt.replace('{n}', String(MAX_MONITOR_NODES))}
              </Typography>
            </Alert>
          )}

          {loading ? (
            <Box sx={{ py: 6, display: 'flex', justifyContent: 'center' }}>
              <CircularProgress size={26} />
            </Box>
          ) : (
            <Stack spacing={1.5}>
              {groups.length > 0 && (
                <Box>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mb: 0.75, fontWeight: 600 }}
                  >
                    {msg.speedtest.groupsLabel} ({groups.length})
                  </Typography>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                      gap: 1,
                    }}
                  >
                    {groups.map((grp) => {
                      const isSel = draftSet.has(grp.name)
                      const disabled = !isSel && atLimit
                      return (
                        <Box
                          key={`grp-${grp.name}`}
                          role="checkbox"
                          aria-checked={isSel}
                          tabIndex={disabled ? -1 : 0}
                          sx={cardSx(isSel, disabled)}
                          onClick={() => !disabled && toggleTarget(grp.name)}
                          onKeyDown={(e) => !disabled && handleCardKeyDown(e, () => toggleTarget(grp.name))}
                        >
                          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                            <Box
                              sx={{
                                width: 16,
                                height: 16,
                                borderRadius: 0.6,
                                border: 1.5,
                                borderColor: isSel ? 'primary.main' : 'divider',
                                bgcolor: isSel ? 'primary.main' : 'transparent',
                                color: 'primary.contrastText',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {isSel && <CheckRounded sx={{ fontSize: 12 }} />}
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography variant="body2" noWrap sx={{ fontWeight: 600, fontSize: 13 }}>
                                {grp.name}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                                {grp.type} → {grp.now}
                              </Typography>
                            </Box>
                          </Stack>
                        </Box>
                      )
                    })}
                  </Box>
                </Box>
              )}

              {groups.length > 0 && nodes.length > 0 && <Divider />}

              {nodes.length > 0 ? (
                <Box>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mb: 0.75, fontWeight: 600 }}
                  >
                    {msg.speedtest.nodesLabel} ({nodes.length})
                  </Typography>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                      gap: 1,
                    }}
                  >
                    {nodes.map((node) => {
                      const isSel = draftSet.has(node.name)
                      const disabled = !isSel && atLimit
                      return (
                        <Box
                          key={`node-${node.name}`}
                          role="checkbox"
                          aria-checked={isSel}
                          tabIndex={disabled ? -1 : 0}
                          sx={cardSx(isSel, disabled)}
                          onClick={() => !disabled && toggleTarget(node.name)}
                          onKeyDown={(e) => !disabled && handleCardKeyDown(e, () => toggleTarget(node.name))}
                        >
                          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                            <Box
                              sx={{
                                width: 16,
                                height: 16,
                                borderRadius: 0.6,
                                border: 1.5,
                                borderColor: isSel ? 'primary.main' : 'divider',
                                bgcolor: isSel ? 'primary.main' : 'transparent',
                                color: 'primary.contrastText',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {isSel && <CheckRounded sx={{ fontSize: 12 }} />}
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography variant="body2" noWrap sx={{ fontWeight: 500, fontSize: 13 }}>
                                {node.name}
                              </Typography>
                              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                                  {node.type}
                                </Typography>
                                {node.udp && (
                                  <Typography variant="caption" color="success.main" sx={{ fontSize: 10.5, fontWeight: 600 }}>
                                    UDP
                                  </Typography>
                                )}
                              </Stack>
                            </Box>
                            {node.delay > 0 && (
                              <Typography
                                variant="caption"
                                sx={{
                                  fontWeight: 600,
                                  color: delayTone(node.delay),
                                  fontVariantNumeric: 'tabular-nums',
                                  flexShrink: 0,
                                }}
                              >
                                {node.delay}ms
                              </Typography>
                            )}
                          </Stack>
                        </Box>
                      )
                    })}
                  </Box>
                </Box>
              ) : (
                groups.length === 0 && (
                  <Box sx={{ py: 4, textAlign: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                      {msg.speedtest.outboundNoMatch}
                    </Typography>
                  </Box>
                )
              )}
            </Stack>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1.5, justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {draft.length === 0
            ? msg.speedtest.monTargetFollow
            : msg.speedtest.monSelectedCountFmt.replace('{n}', String(draft.length))}
        </Typography>
        <Stack direction="row" spacing={1}>
          {draft.length > 0 && (
            <Button size="small" color="inherit" onClick={() => setDraft([])}>
              {msg.speedtest.monNodesClear}
            </Button>
          )}
          <Button size="small" onClick={onClose}>
            {msg.speedtest.cancel}
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={() => {
              onApply(draft)
              onClose()
            }}
          >
            {msg.speedtest.monNodesApply}
          </Button>
        </Stack>
      </DialogActions>
    </>
  )
}

export const MonitorNodesDialog = ({
  open,
  selected,
  onApply,
  onClose,
}: MonitorNodesDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="sm"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && <MonitorNodesDialogBody selected={selected} onApply={onApply} onClose={onClose} />}
  </Dialog>
)
