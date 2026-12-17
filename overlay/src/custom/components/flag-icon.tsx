import { Box } from '@mui/material'

import { countryCodeToEmoji } from '@/custom/components/speedtest/format'
import getSystem from '@/utils/get-system'

export const flagFontFamily =
  getSystem() === 'windows' ? '"twemoji mozilla", sans-serif' : 'sans-serif'

export const FlagEmoji = ({ code }: { code?: string }) => {
  const emoji = countryCodeToEmoji(code)
  if (!emoji) return null
  return (
    <Box
      component="span"
      sx={{
        fontFamily: flagFontFamily,
        display: 'inline-block',
        lineHeight: 1,
      }}
    >
      {emoji}
    </Box>
  )
}
