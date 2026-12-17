import { ChevronRightOutlined, CloseRounded, SearchOutlined } from '@mui/icons-material'
import {
  Box,
  Card,
  CardContent,
  Chip,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useMemo, useState } from 'react'

import type { TrafficStatsItem, TrafficStatsResult } from '@/custom/api/traffic'
import { TrafficRankIcon } from '@/custom/components/traffic/entity-icon'
import { useCustomMessages } from '@/custom/i18n'

import { type TrafficRankTab, formatBytes } from './format'

interface RankListProps {
  result: TrafficStatsResult
  onOpenHost: (host: string) => void
}

export const RankList = ({ result, onOpenHost }: RankListProps) => {
  const theme = useTheme()
  const msg = useCustomMessages()
  const [tab, setTab] = useState<TrafficRankTab>('hosts')
  const [keyword, setKeyword] = useState('')
  const barTrackColor =
    theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.05)'

  const items: TrafficStatsItem[] = useMemo(() => {
    switch (tab) {
      case 'hosts':
        return result.hosts
      case 'processes':
        return result.processes
      case 'nodes':
        return result.nodes
      case 'profiles':
        return result.profiles
      case 'rules':
        return result.rules
    }
  }, [result, tab])

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.path ? item.path.toLowerCase().includes(q) : false),
    )
  }, [items, keyword])

  const maxWeight = useMemo(() => {
    if (filtered.length === 0) return 1
    return filtered.reduce((acc, item) => {
      const val = tab === 'rules' ? (item.hits ?? 0) : item.up + item.down
      return Math.max(acc, val)
    }, 1)
  }, [filtered, tab])

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1.5}
          sx={{
            justifyContent: 'space-between',
            alignItems: { md: 'center' },
            mb: 1.5,
          }}
        >
          <Tabs
            value={tab}
            onChange={(_e, next: TrafficRankTab) => setTab(next)}
            variant="scrollable"
            scrollButtons="auto"
          >
            <Tab value="hosts" label={`${msg.traffic.hosts} (${result.hosts.length})`} />
            <Tab value="processes" label={`${msg.traffic.processes} (${result.processes.length})`} />
            <Tab value="nodes" label={`${msg.traffic.nodes} (${result.nodes.length})`} />
            <Tab value="profiles" label={`${msg.traffic.profiles} (${result.profiles.length})`} />
            <Tab value="rules" label={`${msg.traffic.rules} (${result.rules.length})`} />
          </Tabs>

          <TextField
            size="small"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={msg.traffic.searchPlaceholder}
            sx={{
              minWidth: { xs: '100%', md: 260 },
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
        </Stack>

        {filtered.length === 0 ? (
          <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {msg.traffic.emptyData}
            </Typography>
          </Box>
        ) : (
          <List disablePadding>
            {filtered.map((item, idx) => {
              const total = item.up + item.down
              const weight = tab === 'rules' ? (item.hits ?? 0) : total
              const pct = Math.min(100, Math.max(2, Math.round((weight / maxWeight) * 100)))
              const clickable = tab === 'hosts'

              const rowKey = `${tab}-${item.name}-${item.path ?? ''}`
              const rowContent = (
                  <Box sx={{ width: '100%' }}>
                    <Stack
                      direction="row"
                      spacing={1.5}
                      sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
                    >
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
                        <Chip
                          size="small"
                          label={idx + 1}
                          variant={idx < 3 ? 'filled' : 'outlined'}
                          color={idx < 3 ? 'primary' : 'default'}
                          sx={{ minWidth: 28, height: 22, fontSize: 11 }}
                        />
                        <TrafficRankIcon tab={tab} item={item} size={28} />
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Tooltip title={item.path || item.name} arrow placement="top-start">
                            <Typography
                              variant="body2"
                              sx={{
                                fontWeight: 500,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.name || msg.traffic.unknownProfile}
                            </Typography>
                          </Tooltip>
                          {item.path && (
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              sx={{
                                display: 'block',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.path}
                            </Typography>
                          )}
                        </Box>
                      </Stack>

                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
                        <Box sx={{ textAlign: 'right' }}>
                          <Typography
                            variant="body2"
                            sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                          >
                            {tab === 'rules' && (item.hits ?? 0) > 0
                              ? `${(item.hits ?? 0).toLocaleString()} ${msg.traffic.hits}`
                              : formatBytes(total)}
                          </Typography>
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ fontVariantNumeric: 'tabular-nums' }}
                          >
                            ↑ {formatBytes(item.up)} · ↓ {formatBytes(item.down)}
                          </Typography>
                        </Box>
                        {clickable && <ChevronRightOutlined fontSize="small" color="action" />}
                      </Stack>
                    </Stack>

                    <Box
                      sx={{
                        width: '100%',
                        height: 4,
                        borderRadius: 2,
                        bgcolor: barTrackColor,
                        overflow: 'hidden',
                      }}
                    >
                      <Box
                        sx={{
                          width: `${pct}%`,
                          height: '100%',
                          borderRadius: 2,
                          bgcolor: alpha(theme.palette.primary.main, idx < 3 ? 0.72 : 0.42),
                          transition: 'width 200ms ease',
                        }}
                      />
                    </Box>
                  </Box>
              )

              if (clickable) {
                return (
                  <ListItemButton
                    key={rowKey}
                    onClick={() => onOpenHost(item.name)}
                    sx={{
                      borderRadius: 1.5,
                      px: 1.5,
                      py: 1.25,
                      borderBottom: idx < filtered.length - 1 ? 1 : 0,
                      borderColor: 'divider',
                    }}
                  >
                    {rowContent}
                  </ListItemButton>
                )
              }

              return (
                <Box
                  key={rowKey}
                  sx={{
                    borderRadius: 1.5,
                    px: 1.5,
                    py: 1.25,
                    borderBottom: idx < filtered.length - 1 ? 1 : 0,
                    borderColor: 'divider',
                  }}
                >
                  {rowContent}
                </Box>
              )
            })}
          </List>
        )}
      </CardContent>
    </Card>
  )
}
