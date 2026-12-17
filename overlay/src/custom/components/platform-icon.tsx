import { LanguageOutlined } from '@mui/icons-material'
import { Box } from '@mui/material'
import type { ComponentType, SVGProps } from 'react'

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
}

export const PlatformIcon = ({ platformId, size = 20 }: PlatformIconProps) => {
  const MonoSvg = MONO_ICONS[platformId]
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

  const url = COLOR_ICON_URLS[platformId]
  if (url) {
    return (
      <Box
        component="img"
        src={url}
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

  return <LanguageOutlined sx={{ fontSize: size, color: 'text.secondary' }} />
}
