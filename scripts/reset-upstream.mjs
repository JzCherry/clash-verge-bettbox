import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const targetIdx = args.indexOf('--target')
const targetDir = path.resolve(
  ROOT_DIR,
  targetIdx >= 0 ? args[targetIdx + 1] : path.join('upstream', 'clash-verge-rev'),
)

console.log(`[reset-upstream] Resetting ${targetDir} to clean upstream state...`)
execFileSync('git', ['checkout', '--', '.'], { cwd: targetDir, stdio: 'inherit' })
execFileSync(
  'git',
  ['clean', '-fd', '--exclude=node_modules', '--exclude=target', '--exclude=src-tauri/target'],
  { cwd: targetDir, stdio: 'inherit' },
)
console.log('[reset-upstream] Done.')
