import { spawn } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import type { Action } from '../security/types'
import { redact } from '../security/detect/secrets'

async function resolveExecutable(exe: string): Promise<string> {
  if (process.platform === 'win32' && exe.toLowerCase() === 'npm') {
    const command = await resolveExecutable('node')
    const npmCli = path.join(path.dirname(command), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    try {
      await fs.access(npmCli)
      return npmCli
    } catch {
      return npmCli
    }
  }
  for (const entry of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!entry || path.isAbsolute(entry) === false) continue
    if (entry.toLowerCase().includes(`${path.sep}workspace${path.sep}`)) continue
    for (const suffix of process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['', '.exe']) {
      const candidate = path.join(entry, exe + suffix)
      try {
        await fs.access(candidate)
        return candidate
      } catch {}
    }
  }
  throw new Error(`Executable not found on trusted PATH: ${exe}`)
}

export async function runTerminal(action: Extract<Action, { tool: 'run' }>, signal: AbortSignal): Promise<string> {
  let resolved = await resolveExecutable(action.exe)
  let args = [...action.args]
  if (process.platform === 'win32' && action.exe.toLowerCase() === 'npm') {
    const node = await resolveExecutable('node')
    const npmCli = path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    resolved = node
    args = [npmCli, ...args]
  }
  if (action.exe.toLowerCase() === 'git') {
    args = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL', ...args]
    if (['diff', 'log', 'show'].includes(action.args.find((argument) => !argument.startsWith('-')) ?? '')) {
      args.push('--no-ext-diff', '--no-textconv')
    }
  }
  const cwd = action.cwd ? path.resolve(action.cwd) : process.cwd()
  const tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-home-'))
  const env: Record<string, string> = {}
  for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key]
  env.HOME = tempHome
  env.USERPROFILE = tempHome

  return new Promise((resolve, reject) => {
    const child = spawn(resolved, args, { shell: false, cwd, env, windowsHide: true })
    let output = ''
    let timer: NodeJS.Timeout
    const stop = () => {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true })
      } else {
        try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
    }
    timer = setTimeout(() => { stop(); reject(new Error('Command timed out after 120 seconds.')) }, 120_000)
    signal.addEventListener('abort', stop, { once: true })
    child.stdout?.on('data', (chunk) => { output += chunk.toString(); if (output.length > 110_000) output = output.slice(-110_000) })
    child.stderr?.on('data', (chunk) => { output += chunk.toString(); if (output.length > 110_000) output = output.slice(-110_000) })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      resolve(`${redact(output.slice(0, 100_000))}\nExit code: ${code ?? 'unknown'}`)
    })
  })
}
