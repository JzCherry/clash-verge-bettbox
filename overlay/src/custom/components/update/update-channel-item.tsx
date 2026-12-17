import { MenuItem, Select, type SelectChangeEvent } from '@mui/material'
import { useEffect, useState } from 'react'

import { TooltipIcon } from '@/components/base'
import { SettingItem } from '@/components/setting/mods/setting-comp'
import {
  getUpdateChannel,
  normalizeUpdateChannel,
  readCachedUpdateChannel,
  setUpdateChannel,
  type UpdateChannel,
} from '@/custom/api/updater'
import { useCustomMessages } from '@/custom/i18n'
import { useVerge } from '@/hooks/use-verge'
import { showNotice } from '@/services/notice-service'
import { revalidateQuery, setCacheData } from '@/services/query-client'

export function UpdateChannelSettingItem() {
  const msg = useCustomMessages()
  const { verge } = useVerge()
  const [channel, setChannel] = useState<UpdateChannel>(() =>
    readCachedUpdateChannel(),
  )
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    void getUpdateChannel().then((resolved) => {
      if (active) {
        setChannel(resolved)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const handleChange = async (event: SelectChangeEvent<string>) => {
    const next = normalizeUpdateChannel(event.target.value)
    if (next === channel || saving) return

    const prev = channel
    setChannel(next)
    setSaving(true)
    try {
      const saved = await setUpdateChannel(next)
      setChannel(saved)
      await setCacheData(['checkUpdate'], null)
      showNotice.success(
        saved === 'custom'
          ? msg.updater.switchedToCustom
          : msg.updater.switchedToUpstream,
        2000,
      )
      if (verge?.auto_check_update !== false) {
        void revalidateQuery(['checkUpdate'])
      }
    } catch (err) {
      setChannel(prev)
      showNotice.error(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingItem
      data-setting-target="custom.updater.channel"
      label={msg.updater.channelLabel}
      extra={
        <TooltipIcon title={msg.updater.channelTooltip} sx={{ opacity: '0.7' }} />
      }
    >
      <Select
        size="small"
        value={channel}
        disabled={saving}
        onChange={(e) => {
          void handleChange(e)
        }}
        sx={{ minWidth: 185, '> div': { py: '7.5px' } }}
      >
        <MenuItem value="custom">{msg.updater.channelCustom}</MenuItem>
        <MenuItem value="upstream">{msg.updater.channelUpstream}</MenuItem>
      </Select>
    </SettingItem>
  )
}
