import { Channel, invoke } from '@tauri-apps/api/core'
import { check, type CheckOptions } from '@tauri-apps/plugin-updater'

import type { DownloadEvent, InstallUpdateOutcome } from '@/services/bindings'

export type UpdateChannel = 'custom' | 'upstream'

export interface AppUpdateInfo {
  available: boolean
  version: string
  currentVersion: string
  date?: string | null
  body?: string | null
  channel: UpdateChannel
  releaseUrl: string
  downloadUrl?: string | null
  assetName?: string | null
  sha256Url?: string | null
}

interface CustomUpdateInfoPayload {
  available: boolean
  version: string
  currentVersion: string
  date?: string | null
  body?: string | null
  releaseUrl: string
  downloadUrl?: string | null
  assetName?: string | null
  sha256Url?: string | null
}

const CHANNEL_STORAGE_KEY = 'custom_update_channel'
const CUSTOM_RELEASES_URL =
  'https://github.com/JzCherry/clash-verge-bettbox/releases'
const UPSTREAM_RELEASES_URL =
  'https://github.com/clash-verge-rev/clash-verge-rev/releases'

export function normalizeUpdateChannel(raw?: string | null): UpdateChannel {
  return raw === 'upstream' ? 'upstream' : 'custom'
}

export function readCachedUpdateChannel(): UpdateChannel {
  try {
    return normalizeUpdateChannel(localStorage.getItem(CHANNEL_STORAGE_KEY))
  } catch {
    return 'custom'
  }
}

export function writeCachedUpdateChannel(channel: UpdateChannel): void {
  try {
    localStorage.setItem(CHANNEL_STORAGE_KEY, channel)
  } catch {
    // 忽略受限环境下的 localStorage 写入异常
  }
}

export async function getUpdateChannel(): Promise<UpdateChannel> {
  try {
    const channel = normalizeUpdateChannel(
      await invoke<string>('get_custom_update_channel'),
    )
    writeCachedUpdateChannel(channel)
    return channel
  } catch {
    return readCachedUpdateChannel()
  }
}

export async function setUpdateChannel(
  channel: UpdateChannel,
): Promise<UpdateChannel> {
  const saved = normalizeUpdateChannel(
    await invoke<string>('set_custom_update_channel', { channel }),
  )
  writeCachedUpdateChannel(saved)
  return saved
}

export async function checkForUpdateByChannel(
  options?: CheckOptions,
): Promise<AppUpdateInfo | null> {
  const channel = await getUpdateChannel()

  if (channel === 'upstream') {
    const update = await check(options ?? {})
    if (!update?.available) {
      return null
    }
    return {
      available: true,
      version: update.version,
      currentVersion: update.currentVersion,
      date: update.date,
      body: update.body,
      channel: 'upstream',
      releaseUrl: `${UPSTREAM_RELEASES_URL}/tag/v${update.version}`,
    }
  }

  const info = await invoke<CustomUpdateInfoPayload>('check_custom_update')
  if (!info.available) {
    return null
  }
  return {
    available: true,
    version: info.version,
    currentVersion: info.currentVersion,
    date: info.date,
    body: info.body,
    channel: 'custom',
    releaseUrl:
      info.releaseUrl || `${CUSTOM_RELEASES_URL}/tag/v${info.version}`,
    downloadUrl: info.downloadUrl,
    assetName: info.assetName,
    sha256Url: info.sha256Url,
  }
}

export async function installCustomUpdate(
  params: {
    downloadUrl: string
    assetName: string
    sha256Url?: string | null
  },
  onEvent: (event: DownloadEvent) => void,
): Promise<InstallUpdateOutcome> {
  const channel = new Channel<DownloadEvent>()
  channel.onmessage = onEvent
  return invoke<InstallUpdateOutcome>('install_custom_update', {
    downloadUrl: params.downloadUrl,
    assetName: params.assetName,
    sha256Url: params.sha256Url ?? null,
    onEvent: channel,
  })
}

export async function cancelCustomUpdateDownload(): Promise<void> {
  return invoke('cancel_custom_update_download')
}
