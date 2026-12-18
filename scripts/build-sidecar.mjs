import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const CORE_DIR = path.join(ROOT_DIR, 'toolbox-core')
const BIN_DIR = path.join(CORE_DIR, 'bin')
const GO_TMP_DIR = path.join(ROOT_DIR, '.tmp', 'go')

const TARGET_MAP = {
  'win32-x64': { goos: 'windows', goarch: 'amd64', triple: 'x86_64-pc-windows-msvc', ext: '.exe' },
  'win32-arm64': { goos: 'windows', goarch: 'arm64', triple: 'aarch64-pc-windows-msvc', ext: '.exe' },
  'darwin-x64': { goos: 'darwin', goarch: 'amd64', triple: 'x86_64-apple-darwin', ext: '' },
  'darwin-arm64': { goos: 'darwin', goarch: 'arm64', triple: 'aarch64-apple-darwin', ext: '' },
  'linux-x64': { goos: 'linux', goarch: 'amd64', triple: 'x86_64-unknown-linux-gnu', ext: '' },
  'linux-arm64': { goos: 'linux', goarch: 'arm64', triple: 'aarch64-unknown-linux-gnu', ext: '' },
}

const args = process.argv.slice(2)
const targetIdx = args.indexOf('--target')
const requestedTriple = targetIdx >= 0 ? args[targetIdx + 1] : null

let target = TARGET_MAP[`${process.platform}-${process.arch}`]
if (requestedTriple) {
  const matched = Object.values(TARGET_MAP).find((item) => item.triple === requestedTriple)
  if (!matched) {
    throw new Error(`Unsupported target triple: ${requestedTriple}`)
  }
  target = matched
}
if (!target) {
  throw new Error(`Unsupported host platform: ${process.platform}-${process.arch}`)
}

const outName = `verge-toolbox-${target.triple}${target.ext}`
const outPath = path.join(BIN_DIR, outName)
fs.mkdirSync(BIN_DIR, { recursive: true })
fs.mkdirSync(GO_TMP_DIR, { recursive: true })

const versionFile = path.join(ROOT_DIR, 'VERSION')
const customVersion = fs.existsSync(versionFile)
  ? fs.readFileSync(versionFile, 'utf8').trim() || 'beta.5'
  : 'beta.5'

console.log(`[build-sidecar] Building ${outName} (${customVersion}) (${target.goos}/${target.goarch})...`)
execFileSync(
  'go',
  ['build', '-trimpath', `-ldflags=-s -w -X main.version=${customVersion}`, '-o', outPath, './cmd/verge-toolbox'],
  {
    cwd: CORE_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      GOOS: target.goos,
      GOARCH: target.goarch,
      CGO_ENABLED: '0',
      GOTMPDIR: process.env.GOTMPDIR || GO_TMP_DIR,
    },
  },
)

const sizeMB = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2)
console.log(`[build-sidecar] Done: ${outPath} (${sizeMB} MB)`)
