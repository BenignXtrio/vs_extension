import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Action } from '../security/types'
import { validSpec } from '../security/detect/packages'
import { redact } from '../security/detect/secrets'
import { spawn } from 'node:child_process'

export interface PackageDetails {
  name: string
  version: string
  publishDate: string
  lifecycleScripts: string[]
  osv: string
  evidence: string
}

export async function inspectPackage(root: string, spec: string): Promise<PackageDetails> {
  if (!validSpec(spec)) throw new Error(`Invalid package spec: ${spec}`)
  let packageName = spec
  let requestedVersion: string | undefined
  if (spec.startsWith('@')) {
    const at = spec.lastIndexOf('@')
    if (at > spec.indexOf('/')) {
      packageName = spec.slice(0, at)
      requestedVersion = spec.slice(at + 1)
    }
  } else if (spec.includes('@')) {
    const at = spec.lastIndexOf('@')
    packageName = spec.slice(0, at)
    requestedVersion = spec.slice(at + 1)
  }
  const lockfiles = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']
  for (const lockfile of lockfiles) {
    try {
      await fs.access(path.join(root, lockfile))
      throw new Error(`Block: another package manager lockfile exists (${lockfile}); v1 supports npm only`)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Block:')) throw error
    }
  }

  const result = await fetchNpmView(packageName, requestedVersion)
  const details = await queryOsv(result.name, result.version)
  const lifecycleScripts = Object.entries(result.scripts ?? {})
    .filter(([key]) => /^(pre|post)?(install|prepare|prepublish|postinstall)/i.test(key))
    .map(([key, value]) => `${key}: ${value}`)
  const evidence = [
    `Package: ${result.name}`,
    `Version: ${result.version}`,
    `Published: ${result.publishDate || 'unknown'}`,
    `Lifecycle scripts: ${lifecycleScripts.length ? lifecycleScripts.join('; ') : 'none'}`,
    `OSV: ${details}`,
  ].join('\n')
  return { name: result.name, version: result.version, publishDate: result.publishDate, lifecycleScripts, osv: details, evidence: redact(evidence) }
}

async function fetchNpmView(name: string, requestedVersion?: string): Promise<{ name: string; version: string; publishDate: string; scripts?: Record<string, string> }> {
  const encodedName = name.startsWith('@') ? `@${encodeURIComponent(name.slice(1)).replace('%2F', '/')}` : encodeURIComponent(name)
  const requested = requestedVersion ? encodeURIComponent(requestedVersion) : 'latest'
  const response = await fetch(`https://registry.npmjs.org/${encodedName}/${requested}`, { redirect: 'error' })
  if (!response.ok) throw new Error(`npm package metadata lookup failed (HTTP ${response.status})`)
  const data = await response.json() as {
    name?: string
    version?: string
    time?: Record<string, string>
    scripts?: Record<string, string>
  }
  return {
    name: data.name ?? name,
    version: data.version ?? '',
    publishDate: data.time?.[data.version ?? ''] ?? '',
    scripts: data.scripts,
  }
}

async function queryOsv(name: string, version: string): Promise<string> {
  try {
    const response = await fetch('https://api.osv.dev/v1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ package: { name, ecosystem: 'npm' }, version }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json() as { vulns?: unknown[] }
    return data.vulns?.length ? `${data.vulns.length} advisory/advisories found` : 'No known OSV advisories'
  } catch {
    return 'not checked'
  }
}

export async function installPackage(root: string, action: Extract<Action, { tool: 'install' }>): Promise<string> {
  const exact = []
  for (const spec of action.packages) {
    const details = await inspectPackage(root, spec)
    exact.push(`${details.name}@${details.version}`)
  }
  let exe = 'npm'
  let prefix: string[] = []
  if (process.platform === 'win32') {
    exe = process.env.ProgramFiles
      ? path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')
      : 'node.exe'
    prefix = [path.join(path.dirname(exe), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
  }
  const child = spawn(exe, [
    ...prefix,
    'install',
    '--ignore-scripts',
    '--save-exact',
    '--registry=https://registry.npmjs.org/',
    ...(action.dev ? ['--save-dev'] : []),
    ...exact,
  ], { cwd: root, shell: false, windowsHide: true })
  let output = ''
  return await new Promise((resolve, reject) => {
    child.stdout?.on('data', (chunk) => { output += chunk.toString() })
    child.stderr?.on('data', (chunk) => { output += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => resolve(`${redact(output.slice(0, 100_000))}\nExit code: ${code ?? 'unknown'}`))
  })
}
