import {
  CheckCircleRounded,
  CloseRounded,
  PublicOutlined,
  RefreshOutlined,
  RouteOutlined,
  SearchOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Button,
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

interface OutboundPickerDialogProps {
  open: boolean
  selected: string
  onSelect: (proxyName: string) => void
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

interface OutboundPickerDialogBodyProps {
  selected: string
  onSelect: (proxyName: string) => void
  onClose: () => void
}

const OutboundPickerDialogBody = ({
  selected,
  onSelect,
  onClose,
}: OutboundPickerDialogBodyProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [loading, setLoading] = useState(true)
  const [snapshot, setSnapshot] = useState<OutboundsSnapshot | null>(null)
  const [keyword, setKeyword] = useState('')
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

  const kw = keyword.trim().toLowerCase()
  const groups = useMemo(() => {
    if (!snapshot) return []
    if (!kw) return snapshot.groups
    return snapshot.groups.filter(
      (g) => g.name.toLowerCase().includes(kw) || g.now.toLowerCase().includes(kw),
    )
  }, [snapshot, kw])

  const nodes = useMemo(() => {
    if (!snapshot) return []
    const base = snapshot.nodes.filter((n) => n.name.toUpperCase() !== 'DIRECT')
    if (!kw) return base
    return base.filter(
      (n) =>
        n.name.toLowerCase().includes(kw) ||
        n.type.toLowerCase().includes(kw) ||
        (n.groups ?? []).some((g) => g.toLowerCase().includes(kw)),
    )
  }, [snapshot, kw])

  const choose = (name: string) => {
    onSelect(name)
    onClose()
  }

  const cardSx = (isSelected: boolean) => ({
    px: 1.25,
    py: 0.9,
    borderRadius: 1.75,
    border: 1,
    borderColor: isSelected ? 'primary.main' : 'divider',
    bgcolor: isSelected
      ? alpha(theme.palette.primary.main, isDark ? 0.16 : 0.08)
      : 'background.paper',
    boxShadow: isSelected ? `0 0 0 1px ${alpha(theme.palette.primary.main, 0.2)}` : 'none',
    cursor: 'pointer',
    userSelect: 'none',
    transition: 'all 0.15s ease',
    minWidth: 0,
    '&:hover': {
      borderColor: isSelected ? 'primary.main' : alpha(theme.palette.primary.main, 0.45),
      bgcolor: isSelected
        ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.11)
        : alpha(theme.palette.primary.main, isDark ? 0.06 : 0.03),
    },
    '&:focus-visible': {
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: 1,
    },
  })

  const defaultSubtext =
    snapshot?.default_group && snapshot?.default_node
      ? `${snapshot.default_group} → ${snapshot.default_node}`
      : msg.speedtest.outboundDefault

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
            {msg.speedtest.outboundSelectTitle}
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
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        <Stack spacing={1.75}>
          {error && <Alert severity="error">{error}</Alert>}
          {snapshot && !snapshot.core_running && (
            <Alert severity="info">{msg.speedtest.coreStoppedTip}</Alert>
          )}

          <TextField
            size="small"
            fullWidth
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={msg.speedtest.outboundSearchPlaceholder}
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
                endAdornment: keyword ? (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      onClick={() => setKeyword('')}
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

          {/* Quick outbounds */}
          <Box>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', fontWeight: 600, mb: 0.75 }}
            >
              {msg.speedtest.quickOutboundsLabel}
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                gap: 1,
              }}
            >
              <Box
                role="radio"
                aria-checked={selected === ''}
                tabIndex={0}
                onClick={() => choose('')}
                onKeyDown={(e) => handleCardKeyDown(e, () => choose(''))}
                sx={cardSx(selected === '')}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
                  <RouteOutlined fontSize="small" color="primary" sx={{ flexShrink: 0 }} />
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="body2" noWrap sx={{ fontWeight: selected === '' ? 600 : 500 }}>
                      {msg.speedtest.outboundDefaultSelectedFmt}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                      {defaultSubtext}
                    </Typography>
                  </Box>
                  {selected === '' && (
                    <CheckCircleRounded fontSize="small" color="primary" sx={{ flexShrink: 0 }} />
                  )}
                </Stack>
              </Box>

              <Box
                role="radio"
                aria-checked={selected === 'DIRECT'}
                tabIndex={0}
                onClick={() => choose('DIRECT')}
                onKeyDown={(e) => handleCardKeyDown(e, () => choose('DIRECT'))}
                sx={cardSx(selected === 'DIRECT')}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
                  <PublicOutlined fontSize="small" color="action" sx={{ flexShrink: 0 }} />
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography
                      variant="body2"
                      noWrap
                      sx={{ fontWeight: selected === 'DIRECT' ? 600 : 500 }}
                    >
                      {msg.speedtest.outboundDirect}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                      DIRECT
                    </Typography>
                  </Box>
                  {selected === 'DIRECT' && (
                    <CheckCircleRounded fontSize="small" color="primary" sx={{ flexShrink: 0 }} />
                  )}
                </Stack>
              </Box>
            </Box>
          </Box>

          {/* Unified groups & nodes scroll area */}
          <Box
            sx={{
              maxHeight: 360,
              minHeight: 140,
              overflowY: 'auto',
              p: 1.25,
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              bgcolor: alpha(theme.palette.text.primary, isDark ? 0.04 : 0.025),
              '&::-webkit-scrollbar': {
                width: 6,
              },
              '&::-webkit-scrollbar-thumb': {
                borderRadius: 3,
                bgcolor: alpha(theme.palette.text.primary, isDark ? 0.22 : 0.18),
              },
            }}
          >
            {loading && !snapshot ? (
              <Stack sx={{ minHeight: 116, alignItems: 'center', justifyContent: 'center' }}>
                <CircularProgress size={24} />
              </Stack>
            ) : groups.length === 0 && nodes.length === 0 ? (
              <Stack sx={{ minHeight: 116, alignItems: 'center', justifyContent: 'center' }}>
                <Typography variant="body2" color="text.secondary">
                  {msg.speedtest.outboundNoMatch}
                </Typography>
              </Stack>
            ) : (
              <Stack spacing={1.75}>
                {groups.length > 0 && (
                  <Box>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', fontWeight: 600, mb: 0.75 }}
                    >
                      {msg.speedtest.groupsLabel} ({groups.length})
                    </Typography>
                    <Box
                      sx={{
                        display: 'grid',
                        gridTemplateColumns: {
                          xs: '1fr',
                          sm: 'repeat(2, minmax(0, 1fr))',
                          md: 'repeat(3, minmax(0, 1fr))',
                        },
                        gap: 1,
                      }}
                    >
                      {groups.map((group) => {
                        const isSelected = selected === group.name
                        return (
                          <Box
                            key={group.name}
                            role="radio"
                            aria-checked={isSelected}
                            tabIndex={0}
                            onClick={() => choose(group.name)}
                            onKeyDown={(e) => handleCardKeyDown(e, () => choose(group.name))}
                            sx={cardSx(isSelected)}
                          >
                            <Stack
                              direction="row"
                              spacing={0.75}
                              sx={{ alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}
                            >
                              <Tooltip title={group.name} enterDelay={500} arrow>
                                <Typography
                                  variant="body2"
                                  noWrap
                                  sx={{
                                    minWidth: 0,
                                    flex: 1,
                                    fontWeight: isSelected ? 600 : 500,
                                    fontSize: 13,
                                  }}
                                >
                                  {group.name}
                                </Typography>
                              </Tooltip>
                              {isSelected && (
                                <CheckCircleRounded
                                  sx={{ fontSize: 16, flexShrink: 0 }}
                                  color="primary"
                                />
                              )}
                            </Stack>

                            <Stack
                              direction="row"
                              spacing={0.75}
                              sx={{ alignItems: 'center', mt: 0.4, minWidth: 0 }}
                            >
                              <Box
                                component="span"
                                sx={{
                                  px: 0.65,
                                  py: 0.1,
                                  borderRadius: 0.75,
                                  fontSize: 10.5,
                                  fontWeight: 500,
                                  lineHeight: 1.3,
                                  flexShrink: 0,
                                  bgcolor: alpha(theme.palette.text.primary, isDark ? 0.08 : 0.06),
                                  color: 'text.secondary',
                                }}
                              >
                                {group.type}
                              </Box>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                noWrap
                                sx={{ fontSize: 11, minWidth: 0, flex: 1 }}
                              >
                                → {group.now || '-'}
                              </Typography>
                            </Stack>
                          </Box>
                        )
                      })}
                    </Box>
                  </Box>
                )}

                {nodes.length > 0 && (
                  <Box>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', fontWeight: 600, mb: 0.75 }}
                    >
                      {msg.speedtest.nodesLabel} ({nodes.length})
                    </Typography>
                    <Box
                      sx={{
                        display: 'grid',
                        gridTemplateColumns: {
                          xs: '1fr',
                          sm: 'repeat(2, minmax(0, 1fr))',
                          md: 'repeat(3, minmax(0, 1fr))',
                        },
                        gap: 1,
                      }}
                    >
                      {nodes.map((node) => {
                        const isSelected = selected === node.name
                        return (
                          <Box
                            key={node.name}
                            role="radio"
                            aria-checked={isSelected}
                            tabIndex={0}
                            onClick={() => choose(node.name)}
                            onKeyDown={(e) => handleCardKeyDown(e, () => choose(node.name))}
                            sx={cardSx(isSelected)}
                          >
                            <Stack
                              direction="row"
                              spacing={0.75}
                              sx={{ alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}
                            >
                              <Tooltip title={node.name} enterDelay={500} arrow>
                                <Typography
                                  variant="body2"
                                  noWrap
                                  sx={{
                                    minWidth: 0,
                                    flex: 1,
                                    fontWeight: isSelected ? 600 : 500,
                                    fontSize: 13,
                                  }}
                                >
                                  {node.name}
                                </Typography>
                              </Tooltip>
                              {isSelected && (
                                <CheckCircleRounded
                                  sx={{ fontSize: 16, flexShrink: 0 }}
                                  color="primary"
                                />
                              )}
                            </Stack>

                            <Box
                              sx={{
                                mt: 0.4,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 0.75,
                                minWidth: 0,
                              }}
                            >
                              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                                <Box
                                  component="span"
                                  sx={{
                                    px: 0.65,
                                    py: 0.1,
                                    borderRadius: 0.75,
                                    fontSize: 10.5,
                                    fontWeight: 500,
                                    lineHeight: 1.3,
                                    bgcolor: alpha(theme.palette.text.primary, isDark ? 0.08 : 0.06),
                                    color: 'text.secondary',
                                  }}
                                >
                                  {node.type}
                                </Box>
                                {node.udp && (
                                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                                    UDP
                                  </Typography>
                                )}
                              </Stack>

                              {node.delay > 0 && (
                                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
                                  <Box
                                    sx={{
                                      width: 6,
                                      height: 6,
                                      borderRadius: '50%',
                                      bgcolor: delayTone(node.delay),
                                    }}
                                  />
                                  <Typography
                                    variant="caption"
                                    sx={{
                                      fontSize: 11,
                                      fontVariantNumeric: 'tabular-nums',
                                      color: delayTone(node.delay),
                                    }}
                                  >
                                    {node.delay} ms
                                  </Typography>
                                </Stack>
                              )}
                            </Box>
                          </Box>
                        )
                      })}
                    </Box>
                  </Box>
                )}
              </Stack>
            )}
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>{msg.speedtest.close}</Button>
      </DialogActions>
    </>
  )
}

export const OutboundPickerDialog = ({
  open,
  selected,
  onSelect,
  onClose,
}: OutboundPickerDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="md"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && (
      <OutboundPickerDialogBody selected={selected} onSelect={onSelect} onClose={onClose} />
    )}
  </Dialog>
)
