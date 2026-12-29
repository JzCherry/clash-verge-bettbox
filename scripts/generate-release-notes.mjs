import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const DEFAULT_VERSION_FILE = path.join(ROOT_DIR, 'VERSION')
const DEFAULT_CHANGELOG_FILE = path.join(ROOT_DIR, 'CHANGELOG.md')

function parseArgs(argv) {
  const options = {
    vergeTag: '',
    customVersion: '',
    releaseTag: '',
    releaseTitle: '',
    repo: '',
    commitSha: '',
    checksumsFile: '',
    changelog: DEFAULT_CHANGELOG_FILE,
    output: '',
    check: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    switch (arg) {
      case '--verge-tag':
        options.vergeTag = argv[++i] ?? ''
        break
      case '--custom-version':
        options.customVersion = argv[++i] ?? ''
        break
      case '--release-tag':
        options.releaseTag = argv[++i] ?? ''
        break
      case '--release-title':
        options.releaseTitle = argv[++i] ?? ''
        break
      case '--repo':
        options.repo = argv[++i] ?? ''
        break
      case '--commit-sha':
        options.commitSha = argv[++i] ?? ''
        break
      case '--checksums-file':
        options.checksumsFile = argv[++i] ?? ''
        break
      case '--changelog':
        options.changelog = argv[++i] ?? ''
        break
      case '--output':
        options.output = argv[++i] ?? ''
        break
      case '--check':
        options.check = true
        break
      default:
        throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return options
}

function stripBom(text) {
  return text.replace(/^\uFEFF/, '')
}

function normalizeVersionToken(raw) {
  return raw.trim().replace(/^[vV]/, '').toLowerCase()
}

function extractVersionTokenFromHeading(headingText) {
  const trimmed = headingText.trim()
  const match = trimmed.match(/^\[?([^\s\]()]+)\]?/)
  return match ? normalizeVersionToken(match[1]) : ''
}

function readCustomVersion(explicit) {
  const raw = explicit
    ? explicit
    : fs.existsSync(DEFAULT_VERSION_FILE)
      ? stripBom(fs.readFileSync(DEFAULT_VERSION_FILE, 'utf8'))
      : ''
  return raw.trim().replace(/^-+/, '')
}

function buildDefaultReleaseTitle(vergeTag, customVersion) {
  const baseVer = vergeTag.replace(/^[vV]/, '')
  const displaySuffix = customVersion.replace(/^([a-zA-Z]+)\.([0-9]+.*)$/, '$1 $2')
  return baseVer ? `ClashBox ${baseVer} ${displaySuffix}` : `ClashBox ${displaySuffix}`
}

function parseChangelogSections(markdown) {
  const normalized = stripBom(markdown).replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const sections = []

  let current = null
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    const fenceMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fenceChar) {
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^[ ]{0,3}(`+|~+)[ \t]*$/.test(line)) {
        fenceChar = ''
        fenceLen = 0
      }
      if (current) {
        current.lines.push(line)
      }
      continue
    }

    if (!fenceChar) {
      const headingMatch = line.match(/^##\s+(.+?)\s*$/)
      if (headingMatch) {
        if (current) {
          sections.push(current)
        }
        const heading = headingMatch[1]
        current = {
          heading,
          token: extractVersionTokenFromHeading(heading),
          lines: [],
        }
        continue
      }
    }

    if (current) {
      current.lines.push(line)
    }
  }

  if (current) {
    sections.push(current)
  }

  return sections.map((section) => ({
    heading: section.heading,
    token: section.token,
    body: section.lines.join('\n').trim(),
  }))
}

function demoteLevel3Headings(body) {
  const lines = body.split('\n')
  const result = []
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    const fenceMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fenceChar) {
        fenceChar = marker[0]
        fenceLen = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^[ ]{0,3}(`+|~+)[ \t]*$/.test(line)) {
        fenceChar = ''
        fenceLen = 0
      }
      result.push(line)
      continue
    }

    if (!fenceChar && /^###\s+/.test(line)) {
      result.push(line.replace(/^###(\s+)/, '####$1'))
    } else {
      result.push(line)
    }
  }

  return result.join('\n')
}

export function extractChangelogSection(markdown, { releaseTag = '', customVersion = '', allowAnyUpstreamPrefix = false } = {}) {
  const sections = parseChangelogSections(markdown)
  const targetReleaseToken = releaseTag ? normalizeVersionToken(releaseTag) : ''
  const targetCustomToken = customVersion ? normalizeVersionToken(customVersion) : ''

  let matched = null

  if (targetReleaseToken) {
    matched = sections.find((section) => section.token === targetReleaseToken) ?? null
  }

  if (!matched && targetCustomToken) {
    matched = sections.find((section) => section.token === targetCustomToken) ?? null
  }

  if (!matched && allowAnyUpstreamPrefix && !targetReleaseToken && targetCustomToken) {
    const suffix = `-${targetCustomToken}`
    matched = sections.find((section) => section.token.endsWith(suffix)) ?? null
  }

  if (!matched) {
    return null
  }

  return {
    heading: matched.heading,
    token: matched.token,
    body: demoteLevel3Headings(matched.body),
  }
}

function generateReleaseNotes(options) {
  const vergeTag = options.vergeTag.trim()
  const customVersion = readCustomVersion(options.customVersion)
  if (!customVersion) {
    throw new Error(`VERSION is empty or missing: ${DEFAULT_VERSION_FILE}`)
  }

  const releaseTag = options.releaseTag.trim() || (vergeTag ? `${vergeTag}-${customVersion}` : customVersion)
  const releaseTitle = options.releaseTitle.trim() || buildDefaultReleaseTitle(vergeTag, customVersion)
  const repo = options.repo.trim()
  const commitSha = options.commitSha.trim()

  const changelogPath = path.resolve(options.changelog)
  const changelogMarkdown = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : ''

  const matched = extractChangelogSection(changelogMarkdown, {
    releaseTag,
    customVersion,
    allowAnyUpstreamPrefix: false,
  })

  let notesBody = ''
  if (matched && matched.body) {
    notesBody = matched.body
  } else {
    const upstreamLink = vergeTag
      ? `详见 [上游发布说明](https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/${vergeTag})`
      : '请查看上游 Clash Verge Rev 发布说明'
    notesBody = `- 同步上游 Clash Verge Rev ${vergeTag || ''}（${upstreamLink}）。`.replace(/\s+（/, '（')
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.log(`::warning::No matching section in CHANGELOG.md for ${releaseTag}, using upstream sync fallback.`)
    }
  }

  const metaLines = []
  if (vergeTag) {
    metaLines.push(`- **Upstream Clash Verge Rev**: [${vergeTag}](https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/${vergeTag})`)
  }
  metaLines.push(`- **ClashBox Version**: \`${customVersion}\``)
  if (commitSha && repo) {
    metaLines.push(`- **Corresponding Source**: [\`${commitSha}\`](https://github.com/${repo}/tree/${commitSha})`)
  } else if (commitSha) {
    metaLines.push(`- **Corresponding Source**: \`${commitSha}\``)
  }
  metaLines.push('- **Platform**: Windows x64 (NSIS)')

  const licenseLink = repo
    ? `[GPL-3.0-only](https://github.com/${repo}/blob/main/LICENSE)`
    : '`GPL-3.0-only`'

  const blocks = [
    `## ${releaseTitle} (\`${releaseTag}\`)`,
    '',
    '### 更新说明',
    '',
    notesBody,
    '',
    '---',
    '',
    '> **Unofficial Derivative Build**: This release is a third-party modified build based on Clash Verge Rev with toolbox features ported/adapted from Bettbox. It is **not** affiliated with or endorsed by Clash Verge Rev, Bettbox, or Mihomo. Please report issues from this build to this repository rather than upstream.',
    '',
    metaLines.join('\n'),
    '',
    '### License & Upstream Attribution',
    `- **License**: ${licenseLink}`,
    '- **Upstream & Credits**:',
    '  - [clash-verge-rev/clash-verge-rev](https://github.com/clash-verge-rev/clash-verge-rev) (GPL-3.0-only)',
    '  - [appshubcc/Bettbox](https://github.com/appshubcc/Bettbox) (GPL-3.0)',
    '  - [MetaCubeX/mihomo](https://github.com/MetaCubeX/mihomo) (GPL-3.0)',
  ]

  if (options.checksumsFile) {
    const checksumsPath = path.resolve(options.checksumsFile)
    if (fs.existsSync(checksumsPath)) {
      const checksums = stripBom(fs.readFileSync(checksumsPath, 'utf8')).trim()
      if (checksums) {
        blocks.push(
          '',
          '### SHA256 Checksums',
          '```text',
          checksums,
          '```',
        )
      }
    }
  }

  return `${blocks.join('\n')}\n`
}

function runCheck(options) {
  const customVersion = readCustomVersion(options.customVersion)
  const releaseTag = options.releaseTag.trim()
  if (!customVersion && !releaseTag) {
    console.error('[generate-release-notes] Error: neither --release-tag nor VERSION is available.')
    process.exit(1)
  }

  const changelogPath = path.resolve(options.changelog)
  if (!fs.existsSync(changelogPath)) {
    console.error(`[generate-release-notes] Error: CHANGELOG not found at ${changelogPath}`)
    process.exit(1)
  }

  const markdown = fs.readFileSync(changelogPath, 'utf8')
  const matched = extractChangelogSection(markdown, {
    releaseTag,
    customVersion,
    allowAnyUpstreamPrefix: true,
  })

  const targetDesc = releaseTag || customVersion
  if (!matched) {
    console.error(`[generate-release-notes] Missing CHANGELOG.md section for "${targetDesc}".`)
    console.error('Please add a non-empty section such as `## v<upstream>-<VERSION> (YYYY-MM-DD)` in CHANGELOG.md.')
    process.exit(1)
  }

  if (!matched.body.trim()) {
    console.error(`[generate-release-notes] Section "## ${matched.heading}" in CHANGELOG.md is empty.`)
    process.exit(1)
  }

  console.log(`[generate-release-notes] OK: found changelog section "## ${matched.heading}".`)
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.check) {
    runCheck(options)
    return
  }

  const notes = generateReleaseNotes(options)
  if (options.output) {
    const outPath = path.resolve(options.output)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, notes, 'utf8')
    console.log(`[generate-release-notes] Wrote release notes to ${outPath}`)
  } else {
    process.stdout.write(notes)
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main()
}
