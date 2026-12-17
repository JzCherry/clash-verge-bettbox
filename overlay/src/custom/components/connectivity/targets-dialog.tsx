import {
  AddRounded,
  ArrowDownwardOutlined,
  ArrowUpwardOutlined,
  CloseRounded,
  DeleteOutlineOutlined,
  DragIndicatorOutlined,
  EditOutlined,
  RestartAltOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { type DragEvent, useMemo, useState } from 'react'

import {
  type PlatformCategory,
  type PlatformMeta,
  resetConnectivityPlatforms,
  saveConnectivityPlatforms,
} from '@/custom/api/connectivity'
import { PlatformIcon } from '@/custom/components/platform-icon'
import { useCustomMessages } from '@/custom/i18n'

interface TargetsManageDialogProps {
  open: boolean
  platforms: PlatformMeta[]
  onSaved: (next: PlatformMeta[]) => void
  onClose: () => void
}

function normalizeCustomUrl(raw: string): { url: string; host: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`
  try {
    const u = new URL(withScheme)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) {
      return null
    }
    return { url: u.toString(), host: u.hostname }
  } catch {
    return null
  }
}

interface TargetsManageDialogBodyProps {
  platforms: PlatformMeta[]
  onSaved: (next: PlatformMeta[]) => void
  onClose: () => void
}

const TargetsManageDialogBody = ({
  platforms,
  onSaved,
  onClose,
}: TargetsManageDialogBodyProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const msg = useCustomMessages()

  const [draft, setDraft] = useState<PlatformMeta[]>(() => platforms.map((p) => ({ ...p })))
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formName, setFormName] = useState('')
  const [formUrl, setFormUrl] = useState('')
  const [formCategory, setFormCategory] = useState<PlatformCategory>('service')
  const [formErr, setFormErr] = useState<string | null>(null)

  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  const enabledCount = useMemo(() => draft.filter((p) => p.enabled).length, [draft])

  const catOptions: Array<{ value: PlatformCategory; label: string }> = useMemo(
    () => [
      { value: 'ai', label: msg.connectivity.catAI },
      { value: 'streaming', label: msg.connectivity.catStreaming },
      { value: 'service', label: msg.connectivity.catService },
      { value: 'cn_hk', label: msg.connectivity.catCNHK },
    ],
    [msg],
  )

  const catLabelMap = useMemo(() => {
    const m: Record<PlatformCategory, string> = {
      ai: msg.connectivity.catAI,
      streaming: msg.connectivity.catStreaming,
      service: msg.connectivity.catService,
      cn_hk: msg.connectivity.catCNHK,
    }
    return m
  }, [msg])

  const openAddForm = () => {
    setEditingId(null)
    setFormName('')
    setFormUrl('')
    setFormCategory('service')
    setFormErr(null)
    setFormOpen(true)
  }

  const openEditForm = (item: PlatformMeta) => {
    setEditingId(item.id)
    setFormName(item.name)
    setFormUrl(item.url ?? '')
    setFormCategory(item.category)
    setFormErr(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setEditingId(null)
    setFormErr(null)
  }

  const handleSubmitForm = () => {
    const parsed = normalizeCustomUrl(formUrl)
    if (!parsed) {
      setFormErr(msg.connectivity.manageTargetsInvalidUrl)
      return
    }
    const finalName = formName.trim() || parsed.host
    if (editingId) {
      setDraft((prev) =>
        prev.map((item) =>
          item.id === editingId
            ? {
                ...item,
                name: finalName,
                url: parsed.url,
                category: formCategory,
              }
            : item,
        ),
      )
    } else {
      const newItem: PlatformMeta = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: finalName,
        category: formCategory,
        enabled: true,
        builtin: false,
        url: parsed.url,
      }
      setDraft((prev) => [newItem, ...prev])
    }
    closeForm()
  }

  const toggleEnabled = (id: string, checked: boolean) => {
    setDraft((prev) => prev.map((item) => (item.id === id ? { ...item, enabled: checked } : item)))
  }

  const moveItem = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= draft.length || to >= draft.length) return
    setDraft((prev) => {
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  const removeItem = (id: string) => {
    setDraft((prev) => prev.filter((item) => item.id !== id))
    if (editingId === id) {
      closeForm()
    }
  }

  const handleDragStart = (index: number, e: DragEvent<HTMLDivElement>) => {
    setDragIndex(index)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(index))
  }

  const handleDragOver = (index: number, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverIndex !== index) {
      setDragOverIndex(index)
    }
  }

  const handleDrop = (index: number, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (dragIndex !== null && dragIndex !== index) {
      moveItem(dragIndex, index)
    }
    setDragIndex(null)
    setDragOverIndex(null)
  }

  const handleDragEnd = () => {
    setDragIndex(null)
    setDragOverIndex(null)
  }

  const handleSave = async () => {
    setErrMsg(null)
    setSaving(true)
    try {
      const res = await saveConnectivityPlatforms(draft)
      if (!res.ok) {
        throw new Error(res.error || 'Failed to save connectivity targets')
      }
      onSaved(res.platforms)
      onClose()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmReset = async () => {
    setErrMsg(null)
    setResetting(true)
    try {
      const res = await resetConnectivityPlatforms()
      if (!res.ok) {
        throw new Error(res.error || 'Failed to reset connectivity targets')
      }
      setDraft(res.platforms.map((p) => ({ ...p })))
      onSaved(res.platforms)
      setConfirmReset(false)
      closeForm()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setResetting(false)
    }
  }

  const busy = saving || resetting

  return (
    <>
      <DialogTitle sx={{ py: 1.75, pr: 2 }}>
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h6" component="span" sx={{ fontWeight: 600, fontSize: '1.05rem' }}>
              {msg.connectivity.manageTargetsTitle}
            </Typography>
            <Box
              component="span"
              sx={{
                px: 1,
                py: 0.2,
                borderRadius: 99,
                fontSize: 11.5,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                bgcolor: alpha(theme.palette.primary.main, isDark ? 0.2 : 0.12),
                color: 'primary.main',
              }}
            >
              {msg.connectivity.manageTargetsEnabledSummary} {enabledCount} / {draft.length}
            </Box>
          </Stack>
          <IconButton size="small" disabled={busy} onClick={onClose} aria-label={msg.connectivity.close}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Stack>
      </DialogTitle>

      <DialogContent dividers sx={{ py: 2 }}>
        <Stack spacing={1.5}>
          {errMsg && <Alert severity="error">{errMsg}</Alert>}

          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Typography variant="caption" color="text.secondary">
              {msg.connectivity.manageTargetsDragHint}
            </Typography>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexShrink: 0 }}>
              <Button
                size="small"
                disabled={busy || draft.length === 0}
                onClick={() => setDraft((prev) => prev.map((p) => ({ ...p, enabled: true })))}
                sx={{ minWidth: 'auto', px: 1 }}
              >
                {msg.connectivity.manageTargetsEnableAll}
              </Button>
              <Button
                size="small"
                disabled={busy || draft.length === 0}
                onClick={() => setDraft((prev) => prev.map((p) => ({ ...p, enabled: false })))}
                sx={{ minWidth: 'auto', px: 1 }}
              >
                {msg.connectivity.manageTargetsDisableAll}
              </Button>
              <Button
                size="small"
                variant={formOpen && !editingId ? 'contained' : 'outlined'}
                startIcon={<AddRounded />}
                disabled={busy}
                onClick={() => (formOpen && !editingId ? closeForm() : openAddForm())}
              >
                {msg.connectivity.manageTargetsAddBtn}
              </Button>
            </Stack>
          </Stack>

          {confirmReset && (
            <Alert
              severity="warning"
              action={
                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                  <Button size="small" color="inherit" disabled={resetting} onClick={() => setConfirmReset(false)}>
                    {msg.connectivity.manageTargetsCancel}
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    color="warning"
                    disabled={resetting}
                    onClick={() => void handleConfirmReset()}
                  >
                    {msg.connectivity.confirm}
                  </Button>
                </Stack>
              }
            >
              {msg.connectivity.manageTargetsResetConfirm}
            </Alert>
          )}

          {formOpen && (
            <Box
              sx={{
                p: 1.5,
                borderRadius: 2,
                border: 1,
                borderColor: 'primary.main',
                bgcolor: alpha(theme.palette.primary.main, isDark ? 0.08 : 0.04),
              }}
            >
              <Stack spacing={1.25}>
                <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                    {editingId ? msg.connectivity.manageTargetsEdit : msg.connectivity.manageTargetsAddTitle}
                  </Typography>
                  <IconButton size="small" onClick={closeForm}>
                    <CloseRounded fontSize="small" />
                  </IconButton>
                </Stack>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
                  <TextField
                    size="small"
                    label={msg.connectivity.manageTargetsNameLabel}
                    placeholder={msg.connectivity.manageTargetsNamePlaceholder}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSubmitForm()
                    }}
                    sx={{ flex: 1 }}
                  />
                  <TextField
                    size="small"
                    select
                    label={msg.connectivity.manageTargetsCategoryLabel}
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as PlatformCategory)}
                    sx={{ width: { xs: '100%', sm: 150 } }}
                  >
                    {catOptions.map((opt) => (
                      <MenuItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ alignItems: { sm: 'flex-start' } }}>
                  <TextField
                    size="small"
                    fullWidth
                    label={msg.connectivity.manageTargetsUrlLabel}
                    placeholder={msg.connectivity.manageTargetsUrlPlaceholder}
                    value={formUrl}
                    error={Boolean(formErr)}
                    helperText={formErr ?? undefined}
                    onChange={(e) => {
                      setFormUrl(e.target.value)
                      if (formErr) setFormErr(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSubmitForm()
                    }}
                  />
                  <Button
                    variant="contained"
                    onClick={handleSubmitForm}
                    sx={{ flexShrink: 0, height: 40, px: 2.25 }}
                  >
                    {msg.connectivity.confirm}
                  </Button>
                </Stack>
              </Stack>
            </Box>
          )}

          {draft.length === 0 ? (
            <Alert severity="info">{msg.connectivity.manageTargetsEmpty}</Alert>
          ) : (
            <Box
              sx={{
                maxHeight: 420,
                overflowY: 'auto',
                pr: 0.5,
                '&::-webkit-scrollbar': { width: 6 },
                '&::-webkit-scrollbar-thumb': {
                  borderRadius: 3,
                  bgcolor: alpha(theme.palette.text.primary, isDark ? 0.22 : 0.18),
                },
              }}
            >
              <Stack spacing={0.75}>
                {draft.map((item, idx) => {
                  const isDragging = dragIndex === idx
                  const isDragOver = dragOverIndex === idx && dragIndex !== idx
                  return (
                    <Box
                      key={item.id}
                      draggable={!busy}
                      onDragStart={(e) => handleDragStart(idx, e)}
                      onDragOver={(e) => handleDragOver(idx, e)}
                      onDrop={(e) => handleDrop(idx, e)}
                      onDragEnd={handleDragEnd}
                      sx={{
                        px: 1.25,
                        py: 0.85,
                        borderRadius: 1.75,
                        border: 1,
                        borderColor: isDragOver ? 'primary.main' : 'divider',
                        borderTopWidth: isDragOver ? 2 : 1,
                        bgcolor: item.enabled
                          ? 'background.paper'
                          : alpha(theme.palette.text.primary, isDark ? 0.04 : 0.025),
                        opacity: isDragging ? 0.45 : item.enabled ? 1 : 0.65,
                        transition: 'border-color 0.15s ease, opacity 0.15s ease',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1,
                      }}
                    >
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
                        <DragIndicatorOutlined
                          fontSize="small"
                          sx={{
                            color: 'text.disabled',
                            cursor: 'grab',
                            flexShrink: 0,
                            '&:active': { cursor: 'grabbing' },
                          }}
                        />

                        <Box
                          sx={{
                            width: 28,
                            height: 28,
                            borderRadius: 1.25,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            bgcolor: isDark
                              ? 'rgba(255, 255, 255, 0.08)'
                              : 'rgba(0, 0, 0, 0.04)',
                          }}
                        >
                          <PlatformIcon platformId={item.id} url={item.url} size={18} />
                        </Box>

                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
                            <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                              {item.name}
                            </Typography>
                            <Chip
                              size="small"
                              variant="outlined"
                              label={catLabelMap[item.category]}
                              sx={{ height: 19, fontSize: 10.5, flexShrink: 0 }}
                            />
                            {!item.builtin && (
                              <Chip
                                size="small"
                                color="secondary"
                                variant="outlined"
                                label={msg.connectivity.manageTargetsCustomTag}
                                sx={{ height: 19, fontSize: 10.5, flexShrink: 0 }}
                              />
                            )}
                          </Stack>
                          {item.url && (
                            <Tooltip title={item.url} arrow>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                noWrap
                                sx={{ display: 'block', fontSize: 11 }}
                              >
                                {item.url}
                              </Typography>
                            </Tooltip>
                          )}
                        </Box>
                      </Stack>

                      <Stack direction="row" spacing={0.25} sx={{ alignItems: 'center', flexShrink: 0 }}>
                        <Tooltip title={msg.connectivity.manageTargetsMoveUp} arrow>
                          <span>
                            <IconButton
                              size="small"
                              disabled={busy || idx === 0}
                              onClick={() => moveItem(idx, idx - 1)}
                            >
                              <ArrowUpwardOutlined sx={{ fontSize: 16 }} />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={msg.connectivity.manageTargetsMoveDown} arrow>
                          <span>
                            <IconButton
                              size="small"
                              disabled={busy || idx === draft.length - 1}
                              onClick={() => moveItem(idx, idx + 1)}
                            >
                              <ArrowDownwardOutlined sx={{ fontSize: 16 }} />
                            </IconButton>
                          </span>
                        </Tooltip>
                        {!item.builtin && (
                          <Tooltip title={msg.connectivity.manageTargetsEdit} arrow>
                            <IconButton size="small" disabled={busy} onClick={() => openEditForm(item)}>
                              <EditOutlined sx={{ fontSize: 16 }} />
                            </IconButton>
                          </Tooltip>
                        )}
                        <Tooltip title={msg.connectivity.manageTargetsDelete} arrow>
                          <IconButton
                            size="small"
                            color="error"
                            disabled={busy}
                            onClick={() => removeItem(item.id)}
                          >
                            <DeleteOutlineOutlined sx={{ fontSize: 16 }} />
                          </IconButton>
                        </Tooltip>
                        <Switch
                          size="small"
                          disabled={busy}
                          checked={item.enabled}
                          onChange={(e) => toggleEnabled(item.id, e.target.checked)}
                        />
                      </Stack>
                    </Box>
                  )
                })}
              </Stack>
            </Box>
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5, justifyContent: 'space-between', alignItems: 'center' }}>
        <Button
          color="warning"
          startIcon={<RestartAltOutlined />}
          disabled={busy}
          onClick={() => setConfirmReset(true)}
        >
          {msg.connectivity.manageTargetsResetDefault}
        </Button>

        <Stack direction="row" spacing={1}>
          <Button disabled={busy} onClick={onClose}>
            {msg.connectivity.manageTargetsCancel}
          </Button>
          <Button variant="contained" disabled={busy} onClick={() => void handleSave()}>
            {msg.connectivity.manageTargetsSave}
          </Button>
        </Stack>
      </DialogActions>
    </>
  )
}

export const TargetsManageDialog = ({
  open,
  platforms,
  onSaved,
  onClose,
}: TargetsManageDialogProps) => (
  <Dialog
    open={open}
    onClose={onClose}
    maxWidth="md"
    fullWidth
    slotProps={{ paper: { sx: { borderRadius: 2.5 } } }}
  >
    {open && (
      <TargetsManageDialogBody platforms={platforms} onSaved={onSaved} onClose={onClose} />
    )}
  </Dialog>
)
