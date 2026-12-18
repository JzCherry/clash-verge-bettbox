import { CheckCircleOutlined, ErrorOutlined, RefreshOutlined } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Stack,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useState } from 'react'

import {
  type CustomToolboxInfo,
  type ToolboxHealthResponse,
  fetchToolboxHealth,
} from '@/custom/api/toolbox'
import { useCustomMessages } from '@/custom/i18n'

interface SidecarStatusBannerProps {
  subtitle: string
  plannedFeatures: string
  moduleKey: 'speedtest' | 'traffic_stats' | 'connectivity'
}

export const SidecarStatusBanner = ({
  subtitle,
  plannedFeatures,
  moduleKey,
}: SidecarStatusBannerProps) => {
  const msg = useCustomMessages()
  const [loading, setLoading] = useState(true)
  const [info, setInfo] = useState<CustomToolboxInfo | null>(null)
  const [health, setHealth] = useState<ToolboxHealthResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const res = await fetchToolboxHealth()
    setInfo(res.info)
    setHealth(res.health)
    setError(res.error)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const moduleStage = health?.modules?.[moduleKey] ?? 'pending'

  return (
    <Stack spacing={2}>
      <Card variant="outlined">
        <CardContent>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{
              alignItems: { xs: 'flex-start', sm: 'center' },
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
              {loading ? (
                <CircularProgress size={20} />
              ) : health?.ok ? (
                <CheckCircleOutlined color="success" />
              ) : (
                <ErrorOutlined color="error" />
              )}
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {loading
                    ? msg.status.connecting
                    : health?.ok
                      ? msg.status.connected
                      : msg.status.disconnected}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {subtitle}
                </Typography>
              </Box>
            </Stack>

            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Chip size="small" label={moduleStage} color="primary" variant="outlined" />
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshOutlined />}
                onClick={() => void load()}
                disabled={loading}
              >
                {msg.status.refresh}
              </Button>
            </Stack>
          </Stack>

          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}

          {health && (
            <Box
              sx={{
                mt: 2,
                pt: 1.5,
                borderTop: 1,
                borderColor: 'divider',
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' },
                gap: 1,
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {msg.status.version}:{' '}
                <strong>
                  {/^\d/.test(health.version) ? `v${health.version}` : health.version}
                </strong>
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {msg.status.port}: <strong>127.0.0.1:{info?.port ?? '-'}</strong>
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {msg.status.profile}: <strong>{health.context.profile || '-'}</strong>
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={health.data_dir}
              >
                {msg.status.dataDir}: <strong>{health.data_dir}</strong>
              </Typography>
            </Box>
          )}
        </CardContent>
      </Card>

      <Alert severity="info">
        <Typography variant="body2" sx={{ fontWeight: 500 }} gutterBottom>
          {msg.status.stageHint}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {plannedFeatures}
        </Typography>
      </Alert>
    </Stack>
  )
}
