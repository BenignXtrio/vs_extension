const esbuild = require('esbuild')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const testDir = path.join(__dirname, 'security')
const outDir = path.join(__dirname, '.security-build')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const files = fs.readdirSync(testDir).filter((file) => file.endsWith('.test.ts'))
for (const file of files) {
  esbuild.buildSync({
    entryPoints: [path.join(testDir, file)],
    outfile: path.join(outDir, file.replace(/\.ts$/, '.cjs')),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
  })
}

const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...fs.readdirSync(outDir).map((file) => path.join(outDir, file))], {
  stdio: 'inherit',
})
fs.rmSync(outDir, { recursive: true, force: true })
process.exit(result.status ?? 1)
