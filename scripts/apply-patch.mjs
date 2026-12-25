import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const OVERLAY_DIR = path.join(ROOT_DIR, 'overlay')
const BIN_DIR = path.join(ROOT_DIR, 'toolbox-core', 'bin')
const VERSION_FILE = path.join(ROOT_DIR, 'VERSION')

const customVersion = fs.existsSync(VERSION_FILE)
  ? fs.readFileSync(VERSION_FILE, 'utf8').trim()
  : ''
if (!customVersion) {
  throw new Error(`VERSION file missing or empty: ${VERSION_FILE}`)
}
const normalizedCustomVersion = customVersion.replace(/^-+/, '')
const versionSuffix = `-${normalizedCustomVersion}`

const args = process.argv.slice(2)
const targetIdx = args.indexOf('--target')
const targetDir = path.resolve(
  ROOT_DIR,
  targetIdx >= 0 ? args[targetIdx + 1] : path.join('upstream', 'clash-verge-rev'),
)
const skipBuild = args.includes('--skip-build')

const MARKER = '[custom-toolbox]'

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true })
}

function copyDirRecursive(src, dest) {
  ensureDir(dest)
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath)
    } else {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

function patchTextFile(relPath, transform) {
  const fullPath = path.join(targetDir, relPath)
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Target file not found: ${fullPath}`)
  }
  const raw = fs.readFileSync(fullPath, 'utf8')
  const useCRLF = raw.includes('\r\n')
  const normalized = useCRLF ? raw.replace(/\r\n/g, '\n') : raw
  const updatedNormalized = transform(normalized)
  if (updatedNormalized !== normalized) {
    const out = useCRLF ? updatedNormalized.replace(/\n/g, '\r\n') : updatedNormalized
    fs.writeFileSync(fullPath, out, 'utf8')
    console.log(`[apply-patch] Patched ${relPath}`)
  } else {
    console.log(`[apply-patch] Already up-to-date: ${relPath}`)
  }
}

function insertBeforeAnchor(content, anchor, insertion, fileLabel) {
  if (content.includes(insertion.trim())) {
    return content
  }
  const idx = content.indexOf(anchor)
  if (idx < 0) {
    throw new Error(`Anchor not found in ${fileLabel}: ${JSON.stringify(anchor)}`)
  }
  return content.slice(0, idx) + insertion + content.slice(idx)
}

function insertAfterAnchor(content, anchor, insertion, fileLabel) {
  if (content.includes(insertion.trim())) {
    return content
  }
  const idx = content.indexOf(anchor)
  if (idx < 0) {
    throw new Error(`Anchor not found in ${fileLabel}: ${JSON.stringify(anchor)}`)
  }
  const endIdx = idx + anchor.length
  return content.slice(0, endIdx) + insertion + content.slice(endIdx)
}

if (!fs.existsSync(targetDir)) {
  throw new Error(`Target Clash Verge Rev directory does not exist: ${targetDir}`)
}

if (!skipBuild) {
  execFileSync(process.execPath, [path.join(__dirname, 'build-sidecar.mjs')], {
    stdio: 'inherit',
  })
}

// 1. Copy compiled sidecar binary(ies) into src-tauri/sidecar/
const destSidecarDir = path.join(targetDir, 'src-tauri', 'sidecar')
ensureDir(destSidecarDir)
const binFiles = fs.existsSync(BIN_DIR)
  ? fs.readdirSync(BIN_DIR).filter((name) => name.startsWith('verge-toolbox-'))
  : []
if (binFiles.length === 0) {
  throw new Error(`No compiled verge-toolbox binary found in ${BIN_DIR}`)
}
for (const file of binFiles) {
  fs.copyFileSync(path.join(BIN_DIR, file), path.join(destSidecarDir, file))
  console.log(`[apply-patch] Copied sidecar ${file}`)
}

// 2. Copy independent overlay directories & files
copyDirRecursive(path.join(OVERLAY_DIR, 'src', 'custom'), path.join(targetDir, 'src', 'custom'))
console.log('[apply-patch] Synced src/custom/')

fs.copyFileSync(
  path.join(OVERLAY_DIR, 'src-tauri', 'src', 'custom_toolbox.rs'),
  path.join(targetDir, 'src-tauri', 'src', 'custom_toolbox.rs'),
)
console.log('[apply-patch] Synced src-tauri/src/custom_toolbox.rs')

fs.copyFileSync(
  path.join(OVERLAY_DIR, 'src-tauri', 'src', 'custom_updater.rs'),
  path.join(targetDir, 'src-tauri', 'src', 'custom_updater.rs'),
)
console.log('[apply-patch] Synced src-tauri/src/custom_updater.rs')

// 3. Patch minimal hook points idempotently
patchTextFile('src/services/i18n.ts', (src) => {
  let out = insertAfterAnchor(
    src,
    "import { initReactI18next } from 'react-i18next'\n",
    "import { applyCustomTranslations } from '@/custom/i18n' // [custom-toolbox]\n",
    'src/services/i18n.ts',
  )
  const loadedSectionsTarget = [
    'const getLoadedLanguageSections = (language: string) =>',
    "  Object.keys(i18n.getResourceBundle(language, 'translation') ?? {})",
  ].join('\n')
  const loadedSectionsReplacement = [
    'const getLoadedLanguageSections = (language: string) => // [custom-toolbox]',
    "  Object.keys(i18n.getResourceBundle(language, 'translation') ?? {}).filter(",
    '    (section) => Boolean(localeLoaders[language]?.[section]),',
    '  )',
  ].join('\n')
  if (!out.includes('Boolean(localeLoaders[language]?.[section])')) {
    if (!out.includes(loadedSectionsTarget)) {
      throw new Error('Anchor getLoadedLanguageSections not found in src/services/i18n.ts')
    }
    out = out.replace(loadedSectionsTarget, loadedSectionsReplacement)
  }
  out = insertBeforeAnchor(
    out,
    '  await i18n.changeLanguage(targetLanguage)',
    '  applyCustomTranslations(i18n, targetLanguage) // [custom-toolbox]\n',
    'src/services/i18n.ts',
  )
  return out
})

patchTextFile('src/pages/_navigation-meta.ts', (src) => {
  const snippet = [
    '  // [custom-toolbox]',
    '  speedtest: {',
    "    label: 'custom.nav.speedtest' as unknown as 'layout.components.navigation.tabs.home',",
    "    path: '/speedtest',",
    '  },',
    '  traffic: {',
    "    label: 'custom.nav.traffic' as unknown as 'layout.components.navigation.tabs.home',",
    "    path: '/traffic',",
    '  },',
    '',
  ].join('\n')
  if (src.includes('speedtest:') && src.includes('traffic:')) return src
  return insertBeforeAnchor(src, '  settings: {', snippet, 'src/pages/_navigation-meta.ts')
})

patchTextFile('src/pages/_navigation.tsx', (src) => {
  let out = insertAfterAnchor(
    src,
    "import UnlockPage from './unlock'\n",
    "import { ConnectivityPage, customNavEntries } from '@/custom/navigation' // [custom-toolbox]\n",
    'src/pages/_navigation.tsx',
  )
  if (out.includes('Component: UnlockPage,')) {
    out = out.replace('Component: UnlockPage,', 'Component: ConnectivityPage, // [custom-toolbox]')
  }
  const navSpread = [
    '  // [custom-toolbox]',
    '  ...customNavEntries.map((entry) => ({',
    '    ...entry,',
    "    label: entry.label as NavigationItem['label'],",
    '  })),',
    '',
  ].join('\n')
  if (!out.includes('...customNavEntries.map')) {
    out = insertBeforeAnchor(
      out,
      '  {\n    ...navigationItems.settings,',
      navSpread,
      'src/pages/_navigation.tsx',
    )
  }
  return out
})

patchTextFile('src/pages/home.tsx', (src) => {
  if (src.includes('@/custom/components/ip-risk-card')) return src
  const target = [
    'const preloadIpInfoCard = () =>',
    "  import('@/components/home/ip-info-card').then((module) => ({",
    '    default: module.IpInfoCard,',
    '  }))',
  ].join('\n')
  const replacement = [
    'const preloadIpInfoCard = () => // [custom-toolbox]',
    "  import('@/custom/components/ip-risk-card').then((module) => ({",
    '    default: module.CustomIpRiskCard,',
    '  }))',
  ].join('\n')
  if (!src.includes(target)) {
    throw new Error('Anchor preloadIpInfoCard not found in src/pages/home.tsx')
  }
  return src.replace(target, replacement)
})

patchTextFile('src-tauri/src/lib.rs', (src) => {
  let out = insertAfterAnchor(
    src,
    'mod cmd;\n',
    'pub mod custom_toolbox; // [custom-toolbox]\n',
    'src-tauri/src/lib.rs',
  )
  out = insertAfterAnchor(
    out,
    'pub mod custom_toolbox; // [custom-toolbox]\n',
    'pub mod custom_updater; // [custom-toolbox]\n',
    'src-tauri/src/lib.rs',
  )
  out = insertAfterAnchor(
    out,
    '                resolve::resolve_setup_async();\n',
    '                crate::custom_toolbox::init_async(); // [custom-toolbox]\n',
    'src-tauri/src/lib.rs',
  )
  out = insertAfterAnchor(
    out,
    '        tauri::RunEvent::Exit => {\n',
    '            crate::custom_toolbox::shutdown(); // [custom-toolbox]\n',
    'src-tauri/src/lib.rs',
  )
  if (!out.includes('crate::custom_toolbox::hide_main_window_reliably')) {
    const hideTarget = [
      '                if let Some(window) = WindowManager::get_main_window() {',
      '                    let _ = window.hide();',
      '                }',
    ].join('\n')
    const hideReplacement = [
      '                if let Some(window) = WindowManager::get_main_window() { // [custom-toolbox]',
      '                    crate::custom_toolbox::hide_main_window_reliably(&window);',
      '                }',
    ].join('\n')
    if (!out.includes(hideTarget)) {
      throw new Error('Anchor WindowManager::get_main_window().hide() not found in src-tauri/src/lib.rs')
    }
    out = out.replace(hideTarget, hideReplacement)
  }
  return out
})

patchTextFile('src/hooks/use-visibility.ts', (src) => {
  if (src.includes('event.preventDefault()')) return src
  const target = [
    '  const unlistenCloseRequested = appWindow.onCloseRequested(() => {',
    '    if (!active) return',
    '    setVisible(false)',
    '    updateVisibleSoon()',
    '  })',
  ].join('\n')
  const replacement = [
    '  const unlistenCloseRequested = appWindow.onCloseRequested((event) => { // [custom-toolbox]',
    '    event.preventDefault()',
    '    if (!active) return',
    '    setVisible(false)',
    '    updateVisibleSoon()',
    '  })',
  ].join('\n')
  if (!src.includes(target)) {
    console.warn('[apply-patch] Skipping use-visibility.ts close-requested guard: upstream pattern changed')
    return src
  }
  return src.replace(target, replacement)
})

patchTextFile('src-tauri/src/ipc.rs', (src) => {
  const cleaned = src.replace(
    /^[ \t]*crate::custom_(?:toolbox|updater)::[^\n]*\/\/ \[custom-toolbox\]\n/gm,
    '',
  )
  return insertAfterAnchor(
    cleaned,
    '            cmd::check_media_unlock_item,\n',
    [
      '            crate::custom_toolbox::get_custom_toolbox_info, // [custom-toolbox]',
      '            crate::custom_toolbox::sync_custom_toolbox_context, // [custom-toolbox]',
      '            crate::custom_updater::get_custom_update_channel, // [custom-toolbox]',
      '            crate::custom_updater::set_custom_update_channel, // [custom-toolbox]',
      '            crate::custom_updater::check_custom_update, // [custom-toolbox]',
      '            crate::custom_updater::install_custom_update, // [custom-toolbox]',
      '            crate::custom_updater::cancel_custom_update_download, // [custom-toolbox]\n',
    ].join('\n'),
    'src-tauri/src/ipc.rs',
  )
})

patchTextFile('src-tauri/src/core/updater.rs', (src) => {
  if (src.includes('crate::custom_updater::is_upstream_channel')) return src
  const guard = [
    '        if !crate::custom_updater::is_upstream_channel() { // [custom-toolbox]',
    '            logging!(debug, Type::System, "Silent update skipped: custom update channel active");',
    '            return Ok(());',
    '        }',
    '',
  ].join('\n')
  return insertBeforeAnchor(
    src,
    '        let auto_check = Config::verge().await.latest_arc().auto_check_update.unwrap_or(true);',
    guard,
    'src-tauri/src/core/updater.rs',
  )
})

patchTextFile('src/services/update.ts', (src) => {
  if (src.includes('checkForUpdateByChannel')) return src
  return [
    "import type { CheckOptions } from '@tauri-apps/plugin-updater' // [custom-toolbox]",
    '',
    'import {',
    '  checkForUpdateByChannel,',
    '  type AppUpdateInfo,',
    "} from '@/custom/api/updater'",
    '',
    'export type { AppUpdateInfo }',
    '',
    'export const checkForUpdate = async (',
    '  options?: CheckOptions,',
    '): Promise<AppUpdateInfo | null> => {',
    '  return checkForUpdateByChannel(options)',
    '}',
    '',
  ].join('\n')
})

patchTextFile('src/components/setting/mods/update-viewer.tsx', () => {
  return [
    'export { // [custom-toolbox]',
    '  CustomUpdateViewer as UpdateViewer,',
    '  type UpdateViewerRef,',
    "} from '@/custom/components/update/custom-update-viewer'",
    '',
  ].join('\n')
})

patchTextFile('src/components/setting/setting-verge-advanced.tsx', (src) => {
  let out = insertAfterAnchor(
    src,
    "import { UpdateViewer, type UpdateViewerRef } from './mods/update-viewer'\n",
    "import { UpdateChannelSettingItem } from '@/custom/components/update/update-channel-item' // [custom-toolbox]\n",
    'src/components/setting/setting-verge-advanced.tsx',
  )
  if (!out.includes('<UpdateChannelSettingItem />')) {
    out = insertBeforeAnchor(
      out,
      '      <SettingItem\n        data-setting-target="settings.components.verge.advanced.fields.checkUpdates"',
      '      <UpdateChannelSettingItem /> {/* [custom-toolbox] */}\n\n',
      'src/components/setting/setting-verge-advanced.tsx',
    )
  }
  return out
})

patchTextFile('src-tauri/src/cmd/profile.rs', (src) => {
  if (src.includes('custom_toolbox::sync_context_async')) return src
  const target = [
    '    perform_config_update(target_profile, previous_profile.as_ref())',
    '        .await',
    '        .map_err(|error| coded_error("PROFILE_SWITCH_FAILED", error))',
  ].join('\n')
  const replacement = [
    '    let outcome = perform_config_update(target_profile, previous_profile.as_ref()) // [custom-toolbox]',
    '        .await',
    '        .map_err(|error| coded_error("PROFILE_SWITCH_FAILED", error));',
    '    if outcome.is_ok() {',
    '        crate::custom_toolbox::sync_context_async();',
    '    }',
    '    outcome',
  ].join('\n')
  if (!src.includes(target)) {
    throw new Error('Anchor perform_config_update not found in src-tauri/src/cmd/profile.rs')
  }
  return src.replace(target, replacement)
})

patchTextFile('src-tauri/tauri.conf.json', (src) => {
  const conf = JSON.parse(src)
  const bins = conf?.bundle?.externalBin
  if (!Array.isArray(bins)) {
    throw new Error('bundle.externalBin array not found in src-tauri/tauri.conf.json')
  }
  let changed = false
  const baseVersion = String(conf.version).replace(/-.*$/, '')
  const nextVersion = `${baseVersion}${versionSuffix}`
  if (conf.version !== nextVersion) {
    conf.version = nextVersion
    changed = true
  }
  if (!bins.includes('sidecar/verge-toolbox')) {
    bins.push('sidecar/verge-toolbox')
    changed = true
  }
  if (conf.bundle.createUpdaterArtifacts !== false) {
    conf.bundle.createUpdaterArtifacts = false
    changed = true
  }
  return changed ? JSON.stringify(conf, null, 2) + '\n' : src
})

patchTextFile('package.json', (src) => {
  return src.replace(/^(\s*"version":\s*")([^"]+)(")/m, (_, prefix, ver, suffix) => {
    const baseVersion = ver.replace(/-.*$/, '')
    return `${prefix}${baseVersion}${versionSuffix}${suffix}`
  })
})

patchTextFile('src/index.html', (src) => {
  if (src.includes('<title>ClashBox</title>')) return src
  if (!src.includes('<title>Clash Verge</title>')) {
    throw new Error('Anchor <title>Clash Verge</title> not found in src/index.html')
  }
  return src.replace('<title>Clash Verge</title>', '<title>ClashBox</title>')
})

patchTextFile('src-tauri/src/utils/resolve/window.rs', (src) => {
  if (src.includes('.title("ClashBox")')) return src
  if (!src.includes('.title("Clash Verge")')) {
    throw new Error('Anchor .title("Clash Verge") not found in src-tauri/src/utils/resolve/window.rs')
  }
  return src.replace('.title("Clash Verge")', '.title("ClashBox") // [custom-toolbox]')
})

patchTextFile('src-tauri/src/core/tray/mod.rs', (src) => {
  if (src.includes('"ClashBox {}\\n')) return src
  const target = [
    '        let reassembled_version = *TOOLTIP_VERSION;',
    '',
    '        let tooltip = format!(',
    '            "Clash Verge {}\\n{}: {}\\n{}: {}\\n{}: {}",',
    '            reassembled_version,',
  ].join('\n')
  const replacement = [
    '        let _ = *TOOLTIP_VERSION; // [custom-toolbox]',
    '        let reassembled_version = &app_handle.package_info().version;',
    '',
    '        let tooltip = format!(',
    '            "ClashBox {}\\n{}: {}\\n{}: {}\\n{}: {}",',
    '            reassembled_version,',
  ].join('\n')
  if (!src.includes(target)) {
    throw new Error('Anchor tray tooltip not found in src-tauri/src/core/tray/mod.rs')
  }
  return src.replace(target, replacement)
})

patchTextFile('src/components/connection/connection-table.tsx', (src) => {
  if (src.includes('if (!current || current.id !== field) return { id: field, desc: true }')) {
    return src
  }
  const target = [
    '  const toggleSorting = useCallback((field: ColumnField) => {',
    '    setSorting((current) => {',
    '      if (!current || current.id !== field) return { id: field, desc: false }',
    '      if (!current.desc) return { id: field, desc: true }',
    '      return null',
    '    })',
    '  }, [])',
  ].join('\n')
  const replacement = [
    '  const toggleSorting = useCallback((field: ColumnField) => { // [custom-toolbox]',
    '    setSorting((current) => {',
    '      if (!current || current.id !== field) return { id: field, desc: true }',
    '      if (current.desc) return { id: field, desc: false }',
    '      return null',
    '    })',
    '  }, [])',
  ].join('\n')
  if (!src.includes(target)) {
    throw new Error('Anchor toggleSorting not found in src/components/connection/connection-table.tsx')
  }
  return src.replace(target, replacement)
})

console.log('[apply-patch] All hooks applied cleanly!')
