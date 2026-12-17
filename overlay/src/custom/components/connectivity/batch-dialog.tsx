import {
  CheckRounded,
  CloseRounded,
  LayersOutlined,
  RefreshOutlined,
  SearchOutlined,
} from '@mui/icons-material'
import {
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

import type { PlatformMeta } from '@/custom/api/connectivity'
import { type OutboundsSnapshot, fetchOutbounds } from '@/custom/api/speedtest'
import { PlatformIcon } from '@/custom/components/platform-icon'
import { useCustomMessages } from '@/custom/i18n'

interface BatchSetupDialogProps {
  open: boolean
  platforms: PlatformMeta[]
  selectedProxies: string[]
  selectedPlatforms: string[]
  onApply: (proxies: string[], platformIds: string[]) => void
  onClose: () => void
}

function delayTone(delay: number): 'success.main' | 'warning.main' | 'error.main' {
  if (delay < 150) return 'success.main'
  if (delay < 350) return 'warning.main'
  return 'error.main'
}

function handleCheckboxKeyDown(event: KeyboardEvent<HTMLElement>, onToggle: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    onToggle()
  }
}

interface BatchSetupDialogBodyProps {
  platforms: PlatformMeta[]
  selectedProxies: string[]
  selectedPlatforms: string[]
  onApply: (proxies: string[], platformIds: string[]) => void
  onClose: () => void
}

const BatchSetupDialogBody = ({
  platforms,
  selectedProxies,
  selectedPlatforms,
  onApply,
  onClose,
}: BatchSetupDialogBodyProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [snapshot, setSnapshot] = useState<OutboundsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [proxies, setProxies] = useState<string[]>(selectedProxies)
  const [platIds, setPlatIds] = useState<string[]>(selectedPlatforms)
  const [keyword, setKeyword] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const data = await fetchOutbounds()
      setSnapshot(data)
    } catch {
      setSnapshot(null)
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
      .catch(() => {
        if (active) setSnapshot(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const selectedProxySet = useMemo(() => new Set(proxies), [proxies])
  const selectedPlatSet = useMemo(() => new Set(platIds), [platIds])

  const allNodes = useMemo(() => snapshot?.nodes ?? [], [snapshot])
  const validNodeSet = useMemo(() => new Set(allNodes.map((n) => n.name)), [allNodes])

  const groupOptions = useMemo(() => {
    if (!snapshot?.groups) return []
    return snapshot.groups
      .map((grp) => {
        const members = Array.from(new Set(grp.all.filter((name) => validNodeSet.has(name))))
        const selectedCount = members.reduce(
          (count, name) => (selectedProxySet.has(name) ? count + 1 : count),
          0,
        )
        return {
          name: grp.name,
          members,
          selectedCount,
        }
      })
      .filter((grp) => grp.members.length > 0)
  }, [snapshot, validNodeSet, selectedProxySet])

  const filteredNodes = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return allNodes.filter((node) => {
      if (onlySelected && !selectedProxySet.has(node.name)) {
        return false
      }
      if (!kw) return true
      if (node.name.toLowerCase().includes(kw)) return true
      if (node.type.toLowerCase().includes(kw)) return true
      return (node.groups ?? []).some((group) => group.toLowerCase().includes(kw))
    })
  }, [allNodes, keyword, onlySelected, selectedProxySet])

  const toggleProxy = (name: string) => {
    setProxies((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    )
  }

  const togglePlatform = (id: string) => {
    setPlatIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const toggleGroupMembers = (members: string[]) => {
    const allChecked = members.every((name) => selectedProxySet.has(name))
    if (allChecked) {
      const memberSet = new Set(members)
      setProxies((prev) => prev.filter((name) => !memberSet.has(name)))
      return
    }
    setProxies((prev) => Array.from(new Set([...prev, ...members])))
  }

  const selectAllVisibleNodes = () => {
    const visibleNames = filteredNodes.map((n) => n.name)
    setProxies((prev) => Array.from(new Set([...prev, ...visibleNames])))
  }

  const countBadgeSx = (active: boolean) => ({
    px: 1,
    py: 0.2,
    borderRadius: 99,
    fontSize: 11.5,
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
    bgcolor: active
      ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.12)
      : alpha(theme.palette.text.primary, isDark ? 0.08 : 0.06),
    color: active ? 'primary.main' : 'text.secondary',
  })

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
            {msg.connectivity.batchSelectTitle}
          </Typography>
          <IconButton size="small" onClick={onClose} aria-label={msg.connectivity.close}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        <Stack spacing={2.25}>
          {/* Nodes section */}
          <Box>
            <Stack
              direction="row"
              spacing={1}
              sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.25, flexWrap: 'wrap', gap: 1 }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {msg.connectivity.batchNodesLabel}
                </Typography>
                <Box component="span" sx={countBadgeSx(proxies.length > 0)}>
                  {proxies.length} / {allNodes.length}
                </Box>
              </Stack>

              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip
                  size="small"
                  label={msg.connectivity.batchOnlySelected}
                  color={onlySelected ? 'primary' : 'default'}
                  variant={onlySelected ? 'filled' : 'outlined'}
                  onClick={() => setOnlySelected((prev) => !prev)}
                  sx={{ height: 26, fontSize: 12 }}
                />
                <Button
                  size="small"
                  disabled={filteredNodes.length === 0}
                  onClick={selectAllVisibleNodes}
                  sx={{ minWidth: 'auto', px: 1 }}
                >
                  {msg.connectivity.batchSelectAll}
                </Button>
                <Button
                  size="small"
                  disabled={proxies.length === 0}
                  onClick={() => setProxies([])}
                  sx={{ minWidth: 'auto', px: 1 }}
                >
                  {msg.connectivity.batchClearAll}
                </Button>
                <Tooltip title={msg.status.refresh} arrow>
                  <span>
                    <IconButton
                      size="small"
                      disabled={loading}
                      onClick={() => void refresh()}
                      aria-label={msg.status.refresh}
                    >
                      {loading ? <CircularProgress size={15} /> : <RefreshOutlined fontSize="small" />}
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            </Stack>

            <TextField
              size="small"
              fullWidth
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={msg.connectivity.batchSearchPlaceholder}
              sx={{
                mb: 1.25,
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

            {groupOptions.length > 0 && (
              <Box
                sx={{
                  px: 1.25,
                  py: 1,
                  mb: 1.25,
                  borderRadius: 1.75,
                  border: 1,
                  borderColor: 'divider',
                  bgcolor: alpha(theme.palette.text.primary, isDark ? 0.045 : 0.03),
                }}
              >
                <Stack direction="row" sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
                  <Stack
                    direction="row"
                    spacing={0.5}
                    sx={{ alignItems: 'center', mr: 0.5, color: 'text.secondary' }}
                  >
                    <LayersOutlined sx={{ fontSize: 15 }} />
                    <Typography variant="caption" sx={{ fontWeight: 500 }}>
                      {msg.connectivity.batchSelectGroup}:
                    </Typography>
                  </Stack>

                  {groupOptions.map((grp) => {
                    const allChecked = grp.selectedCount === grp.members.length
                    const partial = grp.selectedCount > 0 && grp.selectedCount < grp.members.length
                    const label =
                      partial
                        ? `${grp.name} · ${grp.selectedCount}/${grp.members.length}`
                        : `${grp.name} · ${grp.members.length}`

                    return (
                      <Chip
                        key={grp.name}
                        size="small"
                        icon={allChecked ? <CheckRounded sx={{ fontSize: '14px !important' }} /> : undefined}
                        label={label}
                        color={allChecked || partial ? 'primary' : 'default'}
                        variant={allChecked ? 'filled' : 'outlined'}
                        onClick={() => toggleGroupMembers(grp.members)}
                        sx={{
                          height: 26,
                          borderRadius: 1.5,
                          fontSize: 12,
                          bgcolor: allChecked
                            ? undefined
                            : partial
                              ? alpha(theme.palette.primary.main, isDark ? 0.14 : 0.08)
                              : 'background.paper',
                        }}
                      />
                    )
                  })}
                </Stack>
              </Box>
            )}

            <Box
              sx={{
                maxHeight: 280,
                minHeight: 132,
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
                <Stack
                  sx={{ minHeight: 108, alignItems: 'center', justifyContent: 'center' }}
                >
                  <CircularProgress size={24} />
                </Stack>
              ) : filteredNodes.length === 0 ? (
                <Stack
                  sx={{ minHeight: 108, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Typography variant="body2" color="text.secondary">
                    {allNodes.length === 0
                      ? msg.connectivity.batchNoNodes
                      : msg.connectivity.batchNoMatchingNodes}
                  </Typography>
                </Stack>
              ) : (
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
                  {filteredNodes.map((node) => {
                    const checked = selectedProxySet.has(node.name)
                    return (
                      <Box
                        key={node.name}
                        role="checkbox"
                        aria-checked={checked}
                        tabIndex={0}
                        onClick={() => toggleProxy(node.name)}
                        onKeyDown={(e) => handleCheckboxKeyDown(e, () => toggleProxy(node.name))}
                        sx={{
                          px: 1.25,
                          py: 0.9,
                          borderRadius: 1.75,
                          border: 1,
                          borderColor: checked ? 'primary.main' : 'divider',
                          bgcolor: checked
                            ? alpha(theme.palette.primary.main, isDark ? 0.16 : 0.08)
                            : 'background.paper',
                          boxShadow: checked
                            ? `0 0 0 1px ${alpha(theme.palette.primary.main, 0.2)}`
                            : 'none',
                          cursor: 'pointer',
                          userSelect: 'none',
                          transition: 'all 0.15s ease',
                          minWidth: 0,
                          '&:hover': {
                            borderColor: checked
                              ? 'primary.main'
                              : alpha(theme.palette.primary.main, 0.45),
                            bgcolor: checked
                              ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.11)
                              : alpha(theme.palette.primary.main, isDark ? 0.06 : 0.03),
                          },
                          '&:focus-visible': {
                            outline: `2px solid ${theme.palette.primary.main}`,
                            outlineOffset: 1,
                          },
                        }}
                      >
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
                          <Box
                            sx={{
                              width: 16,
                              height: 16,
                              borderRadius: 0.75,
                              flexShrink: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              border: checked ? 'none' : '1.5px solid',
                              borderColor: checked ? 'transparent' : alpha(theme.palette.text.secondary, 0.45),
                              bgcolor: checked ? 'primary.main' : 'transparent',
                              color: 'primary.contrastText',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            {checked && <CheckRounded sx={{ fontSize: 12 }} />}
                          </Box>

                          <Tooltip title={node.name} enterDelay={500} arrow>
                            <Typography
                              variant="body2"
                              noWrap
                              sx={{
                                minWidth: 0,
                                flex: 1,
                                fontWeight: checked ? 600 : 500,
                                fontSize: 13,
                                lineHeight: 1.35,
                              }}
                            >
                              {node.name}
                            </Typography>
                          </Tooltip>
                        </Stack>

                        <Box
                          sx={{
                            pl: 3,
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
              )}
            </Box>
          </Box>

          <Divider />

          {/* Platforms section */}
          <Box>
            <Stack
              direction="row"
              spacing={1}
              sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {msg.connectivity.batchPlatformsLabel}
                </Typography>
                <Box component="span" sx={countBadgeSx(platIds.length > 0)}>
                  {platIds.length} / {platforms.length}
                </Box>
              </Stack>

              <Stack direction="row" spacing={0.75}>
                <Button
                  size="small"
                  disabled={platforms.length === 0}
                  onClick={() => setPlatIds(platforms.map((p) => p.id))}
                  sx={{ minWidth: 'auto', px: 1 }}
                >
                  {msg.connectivity.batchSelectAll}
                </Button>
                <Button
                  size="small"
                  disabled={platIds.length === 0}
                  onClick={() => setPlatIds([])}
                  sx={{ minWidth: 'auto', px: 1 }}
                >
                  {msg.connectivity.batchClearAll}
                </Button>
              </Stack>
            </Stack>

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))',
                gap: 0.875,
              }}
            >
              {platforms.map((p) => {
                const checked = selectedPlatSet.has(p.id)
                return (
                  <Box
                    key={p.id}
                    role="checkbox"
                    aria-checked={checked}
                    tabIndex={0}
                    onClick={() => togglePlatform(p.id)}
                    onKeyDown={(e) => handleCheckboxKeyDown(e, () => togglePlatform(p.id))}
                    sx={{
                      px: 1.25,
                      py: 0.8,
                      borderRadius: 1.75,
                      border: 1,
                      borderColor: checked ? 'primary.main' : 'divider',
                      bgcolor: checked
                        ? alpha(theme.palette.primary.main, isDark ? 0.16 : 0.08)
                        : 'background.paper',
                      boxShadow: checked
                        ? `0 0 0 1px ${alpha(theme.palette.primary.main, 0.2)}`
                        : 'none',
                      cursor: 'pointer',
                      userSelect: 'none',
                      transition: 'all 0.15s ease',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 0.75,
                      minWidth: 0,
                      '&:hover': {
                        borderColor: checked
                          ? 'primary.main'
                          : alpha(theme.palette.primary.main, 0.45),
                        bgcolor: checked
                          ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.11)
                          : alpha(theme.palette.primary.main, isDark ? 0.06 : 0.03),
                      },
                      '&:focus-visible': {
                        outline: `2px solid ${theme.palette.primary.main}`,
                        outlineOffset: 1,
                      },
                    }}
                  >
                    <Stack direction="row" spacing={0.875} sx={{ alignItems: 'center', minWidth: 0 }}>
                      <PlatformIcon platformId={p.id} url={p.url} size={18} />
                      <Typography
                        variant="body2"
                        noWrap
                        sx={{
                          minWidth: 0,
                          fontSize: 13,
                          fontWeight: checked ? 600 : 400,
                        }}
                      >
                        {p.name}
                      </Typography>
                    </Stack>

                    <Box
                      sx={{
                        width: 15,
                        height: 15,
                        borderRadius: '50%',
                        flexShrink: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        bgcolor: checked ? 'primary.main' : 'transparent',
                        color: 'primary.contrastText',
                        border: checked ? 'none' : '1.5px solid',
                        borderColor: checked ? 'transparent' : alpha(theme.palette.text.secondary, 0.35),
                      }}
                    >
                      {checked && <CheckRounded sx={{ fontSize: 11 }} />}
                    </Box>
                  </Box>
                )
              })}
            </Box>
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5, justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="caption" color="text.secondary">
          {proxies.length} {msg.connectivity.batchSelectedNodesUnit} × {platIds.length}{' '}
          {msg.connectivity.batchSelectedPlatformsUnit}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose}>{msg.connectivity.close}</Button>
          <Button
            variant="contained"
            disabled={proxies.length === 0 || platIds.length === 0}
            onClick={() => {
              onApply(proxies, platIds)
              onClose()
            }}
          >
            {msg.connectivity.confirm}
          </Button>
        </Stack>
      </DialogActions>
    </>
  )
}

export const BatchSetupDialog = ({
  open,
  platforms,
  selectedProxies,
  selectedPlatforms,
  onApply,
  onClose,
}: BatchSetupDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="md"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && (
      <BatchSetupDialogBody
        platforms={platforms}
        selectedProxies={selectedProxies}
        selectedPlatforms={selectedPlatforms}
        onApply={onApply}
        onClose={onClose}
      />
    )}
  </Dialog>
)
