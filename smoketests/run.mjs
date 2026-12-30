import { spawnSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { build } from 'esbuild'

const out = '.smoke'
rmSync(out, { recursive: true, force: true })
const entries = readdirSync('smoketests').filter((f) => f.endsWith('.smoke.ts')).map((f) => `smoketests/${f}`)
await build({ entryPoints: entries, bundle: true, platform: 'node', outdir: out, external: ['vscode'], outExtension: { '.js': '.cjs' } })
const files = readdirSync(out).map((f) => `${out}/${f}`)
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
rmSync(out, { recursive: true, force: true })
process.exit(result.status ?? 1)
