import { LanguageOutlined } from '@mui/icons-material'
import { Box } from '@mui/material'
import { type ComponentType, type SVGProps, useEffect, useState } from 'react'

import { getToolboxInfo } from '@/custom/api/toolbox'

import AppleIcon from '@/custom/assets/platforms/Apple.svg?react'
import BilibiliUrl from '@/custom/assets/platforms/Bilibili.svg'
import ClaudeUrl from '@/custom/assets/platforms/Claude.svg'
import DisneyUrl from '@/custom/assets/platforms/Disney.svg'
import GeminiUrl from '@/custom/assets/platforms/Gemini.svg'
import GitHubIcon from '@/custom/assets/platforms/GitHub.svg?react'
import GrokIcon from '@/custom/assets/platforms/Grok.svg?react'
import IqiyiUrl from '@/custom/assets/platforms/iQIYI.svg'
import MyTvSuperUrl from '@/custom/assets/platforms/MyTVSuper.svg'
import NetflixUrl from '@/custom/assets/platforms/Netflix.svg'
import OpenAIUrl from '@/custom/assets/platforms/OpenAI.svg'
import PayPalUrl from '@/custom/assets/platforms/PayPal.svg'
import RedditUrl from '@/custom/assets/platforms/Reddit.svg'
import SpotifyUrl from '@/custom/assets/platforms/Spotify.svg'
import SteamUrl from '@/custom/assets/platforms/Steam.svg'
import TelegramUrl from '@/custom/assets/platforms/Telegram.svg'
import TikTokUrl from '@/custom/assets/platforms/TikTok.svg'
import WikipediaIcon from '@/custom/assets/platforms/Wikipedia.svg?react'
import YouTubeUrl from '@/custom/assets/platforms/YouTube.svg'

const MONO_ICONS: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  grok: GrokIcon,
  github: GitHubIcon,
  wikipedia: WikipediaIcon,
  apple: AppleIcon,
}

const COLOR_ICON_URLS: Record<string, string> = {
  openai: OpenAIUrl,
  claude: ClaudeUrl,
  gemini: GeminiUrl,
  netflix: NetflixUrl,
  disney: DisneyUrl,
  youtube: YouTubeUrl,
  spotify: SpotifyUrl,
  tiktok: TikTokUrl,
  telegram: TelegramUrl,
  reddit: RedditUrl,
  steam: SteamUrl,
  paypal: PayPalUrl,
  bilibili: BilibiliUrl,
  iqiyi: IqiyiUrl,
  mytvsuper: MyTvSuperUrl,
}

interface PlatformIconProps {
  platformId: string
  size?: number
  url?: string
}

let cachedToolboxBase: { baseUrl: string; token: string } | null = null

function extractHostname(rawUrl?: string): string {
  if (!rawUrl) return ''
  try {
    const normalized = rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`
    return new URL(normalized).hostname
  } catch {
    return ''
  }
}

export const PlatformIcon = ({ platformId, size = 20, url: targetUrl }: PlatformIconProps) => {
  const [base, setBase] = useState(cachedToolboxBase)
  const [iconFailed, setIconFailed] = useState(false)

  const MonoSvg = MONO_ICONS[platformId]
  const colorUrl = COLOR_ICON_URLS[platformId]
  const hostname = !MonoSvg && !colorUrl ? extractHostname(targetUrl) : ''

  useEffect(() => {
    setIconFailed(false)
  }, [hostname])

  useEffect(() => {
    if (!hostname || base) return
    let active = true
    void getToolboxInfo()
      .then((info) => {
        if (active && info.running && info.port) {
          cachedToolboxBase = {
            baseUrl: `http://127.0.0.1:${info.port}`,
            token: info.token,
          }
          setBase(cachedToolboxBase)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [hostname, base])

  if (MonoSvg) {
    return (
      <Box
        component="span"
        sx={{
          width: size,
          height: size,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'inherit',
          flexShrink: 0,
        }}
      >
        <MonoSvg width={size} height={size} />
      </Box>
    )
  }

  if (colorUrl) {
    return (
      <Box
        component="img"
        src={colorUrl}
        alt={platformId}
        sx={{
          width: size,
          height: size,
          objectFit: 'contain',
          display: 'block',
          flexShrink: 0,
        }}
      />
    )
  }

  if (hostname && base && !iconFailed) {
    const src = `${base.baseUrl}/api/icons/site?domain=${encodeURIComponent(hostname)}&token=${encodeURIComponent(base.token)}`
    return (
      <Box
        component="img"
        src={src}
        alt={platformId}
        onError={() => setIconFailed(true)}
        sx={{
          width: size,
          height: size,
          objectFit: 'contain',
          borderRadius: 0.5,
          display: 'block',
          flexShrink: 0,
        }}
      />
    )
  }

  return <LanguageOutlined sx={{ fontSize: size, color: 'text.secondary' }} />
}
