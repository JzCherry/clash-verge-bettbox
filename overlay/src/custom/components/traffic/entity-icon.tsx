import {
  AltRouteOutlined,
  AppsOutlined,
  DescriptionOutlined,
  HubOutlined,
  MemoryOutlined,
  PublicOutlined,
  SportsEsportsOutlined,
  TerminalOutlined,
} from '@mui/icons-material'
import { Box, Typography } from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { useEffect, useState } from 'react'

import { getToolboxInfo } from '@/custom/api/toolbox'
import type { TrafficStatsItem } from '@/custom/api/traffic'
import { PlatformIcon } from '@/custom/components/platform-icon'

import type { TrafficRankTab } from './format'

interface ToolboxBase {
  baseUrl: string
  token: string
}

let cachedToolboxBase: ToolboxBase | null = null
let pendingToolboxBase: Promise<ToolboxBase | null> | null = null

function loadToolboxBase(): Promise<ToolboxBase | null> {
  if (cachedToolboxBase) return Promise.resolve(cachedToolboxBase)
  if (!pendingToolboxBase) {
    pendingToolboxBase = getToolboxInfo()
      .then((info) => {
        if (info.running && info.port) {
          cachedToolboxBase = {
            baseUrl: `http://127.0.0.1:${info.port}`,
            token: info.token,
          }
          return cachedToolboxBase
        }
        return null
      })
      .catch(() => null)
      .finally(() => {
        pendingToolboxBase = null
      })
  }
  return pendingToolboxBase
}

function useToolboxBase(): ToolboxBase | null {
  const [base, setBase] = useState<ToolboxBase | null>(cachedToolboxBase)
  useEffect(() => {
    if (base) return
    let active = true
    void loadToolboxBase().then((res) => {
      if (active && res) setBase(res)
    })
    return () => {
      active = false
    }
  }, [base])
  return base
}

const DOMAIN_PLATFORM_RULES: Array<{ suffix: string; platformId: string }> = [
  { suffix: 'openai.com', platformId: 'openai' },
  { suffix: 'chatgpt.com', platformId: 'openai' },
  { suffix: 'oaistatic.com', platformId: 'openai' },
  { suffix: 'oaiusercontent.com', platformId: 'openai' },
  { suffix: 'anthropic.com', platformId: 'claude' },
  { suffix: 'claude.ai', platformId: 'claude' },
  { suffix: 'gemini.google.com', platformId: 'gemini' },
  { suffix: 'x.ai', platformId: 'grok' },
  { suffix: 'grok.com', platformId: 'grok' },
  { suffix: 'netflix.com', platformId: 'netflix' },
  { suffix: 'nflxvideo.net', platformId: 'netflix' },
  { suffix: 'nflximg.net', platformId: 'netflix' },
  { suffix: 'disneyplus.com', platformId: 'disney' },
  { suffix: 'disney.com', platformId: 'disney' },
  { suffix: 'youtube.com', platformId: 'youtube' },
  { suffix: 'youtu.be', platformId: 'youtube' },
  { suffix: 'googlevideo.com', platformId: 'youtube' },
  { suffix: 'ytimg.com', platformId: 'youtube' },
  { suffix: 'spotify.com', platformId: 'spotify' },
  { suffix: 'scdn.co', platformId: 'spotify' },
  { suffix: 'tiktok.com', platformId: 'tiktok' },
  { suffix: 'tiktokcdn.com', platformId: 'tiktok' },
  { suffix: 'tiktokv.com', platformId: 'tiktok' },
  { suffix: 'telegram.org', platformId: 'telegram' },
  { suffix: 't.me', platformId: 'telegram' },
  { suffix: 'tdesktop.com', platformId: 'telegram' },
  { suffix: 'github.com', platformId: 'github' },
  { suffix: 'githubusercontent.com', platformId: 'github' },
  { suffix: 'githubassets.com', platformId: 'github' },
  { suffix: 'reddit.com', platformId: 'reddit' },
  { suffix: 'redd.it', platformId: 'reddit' },
  { suffix: 'redditmedia.com', platformId: 'reddit' },
  { suffix: 'wikipedia.org', platformId: 'wikipedia' },
  { suffix: 'wikimedia.org', platformId: 'wikipedia' },
  { suffix: 'steampowered.com', platformId: 'steam' },
  { suffix: 'steamcommunity.com', platformId: 'steam' },
  { suffix: 'steamstatic.com', platformId: 'steam' },
  { suffix: 'steamcontent.com', platformId: 'steam' },
  { suffix: 'apple.com', platformId: 'apple' },
  { suffix: 'icloud.com', platformId: 'apple' },
  { suffix: 'cdn-apple.com', platformId: 'apple' },
  { suffix: 'mzstatic.com', platformId: 'apple' },
  { suffix: 'paypal.com', platformId: 'paypal' },
  { suffix: 'paypalobjects.com', platformId: 'paypal' },
  { suffix: 'bilibili.com', platformId: 'bilibili' },
  { suffix: 'bilivideo.com', platformId: 'bilibili' },
  { suffix: 'hdslb.com', platformId: 'bilibili' },
  { suffix: 'biliapi.net', platformId: 'bilibili' },
  { suffix: 'iqiyi.com', platformId: 'iqiyi' },
  { suffix: 'iq.com', platformId: 'iqiyi' },
  { suffix: 'mytvsuper.com', platformId: 'mytvsuper' },
]

function matchDomainPlatformId(domain: string): string | null {
  const normalized = domain.trim().toLowerCase().replace(/\.$/, '')
  if (!normalized) return null
  for (const rule of DOMAIN_PLATFORM_RULES) {
    if (normalized === rule.suffix || normalized.endsWith(`.${rule.suffix}`)) {
      return rule.platformId
    }
  }
  return null
}

function isIPAddress(value: string): boolean {
  const v = value.trim()
  if (!v) return false
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return true
  return v.includes(':')
}

function isTelegramIP(ip: string): boolean {
  const v = ip.trim()
  return (
    v.startsWith('91.108.') ||
    v.startsWith('149.154.') ||
    v.startsWith('95.161.') ||
    v.startsWith('185.76.151.')
  )
}

function renderProcessFallbackIcon(name: string, fontSize: number) {
  const lower = name.toLowerCase()
  const sx = { fontSize, color: 'secondary.main' }
  if (
    lower.includes('chrome') ||
    lower.includes('msedge') ||
    lower.includes('firefox') ||
    lower.includes('brave') ||
    lower.includes('opera') ||
    lower.includes('safari') ||
    lower.includes('arc')
  ) {
    return <PublicOutlined sx={sx} />
  }
  if (
    lower.includes('code') ||
    lower.includes('cursor') ||
    lower.includes('node') ||
    lower.includes('python') ||
    lower.includes('git') ||
    lower.includes('powershell') ||
    lower.includes('cmd') ||
    lower.includes('wt') ||
    lower.includes('terminal') ||
    lower.includes('go') ||
    lower.includes('cargo') ||
    lower.includes('rustc')
  ) {
    return <TerminalOutlined sx={sx} />
  }
  if (
    lower.includes('steam') ||
    lower.includes('epic') ||
    lower.includes('game') ||
    lower.includes('riot') ||
    lower.includes('unity') ||
    lower.includes('unreal')
  ) {
    return <SportsEsportsOutlined sx={sx} />
  }
  if (
    lower.includes('mihomo') ||
    lower.includes('clash') ||
    lower.includes('svchost') ||
    lower.includes('system') ||
    lower.includes('verge')
  ) {
    return <MemoryOutlined sx={sx} />
  }
  return <AppsOutlined sx={sx} />
}

export const DomainIcon = ({ domain, size = 28 }: { domain: string; size?: number }) => {
  const theme = useTheme()
  const base = useToolboxBase()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const normalized = domain.trim().toLowerCase()
  const platformId = matchDomainPlatformId(normalized)
  const isIP = isIPAddress(normalized) && !isTelegramIP(normalized)

  const neutralBoxSx = {
    width: size,
    height: size,
    borderRadius: 1.5,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    bgcolor: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.04)',
    color: 'text.primary',
  }

  const boxSx = {
    width: size,
    height: size,
    borderRadius: 1.5,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    bgcolor: alpha(theme.palette.primary.main, 0.1),
  }

  if (platformId) {
    return (
      <Box sx={neutralBoxSx}>
        <PlatformIcon platformId={platformId} size={Math.round(size * 0.68)} />
      </Box>
    )
  }

  if (isIP || !normalized) {
    return (
      <Box sx={boxSx}>
        <PublicOutlined sx={{ fontSize: Math.round(size * 0.62), color: 'primary.main' }} />
      </Box>
    )
  }

  const src = base
    ? `${base.baseUrl}/api/icons/site?domain=${encodeURIComponent(normalized)}&token=${encodeURIComponent(base.token)}`
    : null
  if (src && failedSrc !== src) {
    return (
      <Box sx={neutralBoxSx}>
        <Box
          component="img"
          src={src}
          alt={normalized}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          sx={{
            width: Math.round(size * 0.72),
            height: Math.round(size * 0.72),
            objectFit: 'contain',
            borderRadius: 0.75,
            display: 'block',
          }}
        />
      </Box>
    )
  }

  const letter = normalized.charAt(0).toUpperCase() || '?'
  return (
    <Box sx={boxSx}>
      <Typography
        variant="caption"
        sx={{
          fontSize: Math.round(size * 0.45),
          fontWeight: 700,
          color: 'primary.main',
          lineHeight: 1,
        }}
      >
        {letter}
      </Typography>
    </Box>
  )
}

export const ProcessIcon = ({
  name,
  path,
  size = 28,
}: {
  name: string
  path?: string
  size?: number
}) => {
  const theme = useTheme()
  const base = useToolboxBase()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const neutralBoxSx = {
    width: size,
    height: size,
    borderRadius: 1.5,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    bgcolor: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.04)',
  }

  const boxSx = {
    width: size,
    height: size,
    borderRadius: 1.5,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    bgcolor: alpha(theme.palette.secondary.main, 0.1),
  }

  let src: string | null = null
  if (base && (path || name)) {
    const sp = new URLSearchParams()
    if (path) sp.set('path', path)
    if (name) sp.set('name', name)
    sp.set('token', base.token)
    src = `${base.baseUrl}/api/icons/process?${sp.toString()}`
  }

  if (src && failedSrc !== src) {
    return (
      <Box sx={neutralBoxSx}>
        <Box
          component="img"
          src={src}
          alt={name}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          sx={{
            width: Math.round(size * 0.78),
            height: Math.round(size * 0.78),
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </Box>
    )
  }

  return <Box sx={boxSx}>{renderProcessFallbackIcon(name, Math.round(size * 0.62))}</Box>
}

export const TrafficRankIcon = ({
  tab,
  item,
  size = 28,
}: {
  tab: TrafficRankTab
  item: TrafficStatsItem
  size?: number
}) => {
  const theme = useTheme()
  if (tab === 'hosts') {
    return <DomainIcon domain={item.name} size={size} />
  }
  if (tab === 'processes') {
    return <ProcessIcon name={item.name} path={item.path} size={size} />
  }
  const iconSize = Math.round(size * 0.6)
  return (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: 1.5,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        bgcolor: alpha(theme.palette.text.primary, 0.06),
      }}
    >
      {tab === 'nodes' ? (
        <HubOutlined sx={{ fontSize: iconSize, color: 'text.secondary' }} />
      ) : tab === 'profiles' ? (
        <DescriptionOutlined sx={{ fontSize: iconSize, color: 'text.secondary' }} />
      ) : (
        <AltRouteOutlined sx={{ fontSize: iconSize, color: 'text.secondary' }} />
      )}
    </Box>
  )
}
