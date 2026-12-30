import type { Finding } from '../types'

const BLOCK: [RegExp, string][] = [
  [/^(sudo|su|doas|runas)$/, 'privilege escalation'],
  [/^(format|diskpart|mkfs.*|dd|shutdown|reboot|reg|bcdedit|netsh|iptables)$/, 'system operation'],
  [/^(cmd|powershell|pwsh|bash|sh|zsh|fish|wsl)$/, 'nested shell'],
  [/^(env|xargs|nohup|start|timeout)$/, 'runs another program'],
  [/^(ssh|scp|sftp|nc|ncat)$/, 'remote access'],
  [/^(rm|rmdir|del|erase|shred)$/, 'use the delete tool'],
  [/^(npx|pnpx|bunx|pip\d*|pipx|uv|uvx|poetry|gem|cargo)$/, 'downloads or installs code'],
]
const INTERPRETER = /^(node|nodejs|python(\d+(\.\d+)*)?|py|deno|bun|ruby|perl|php)$/
const INLINE = /^(-[ecpr]|--eval|--print|--require|--import|--loader)/i

export function checkCommand(exe: string, args: string[]): Finding[] {
  const block = (reason: string): Finding[] => [{ level: 'block', rule: 'command', reason }]
  if (/[\\/:]/.test(exe) || /[. ]$/.test(exe)) return block('Executable must be a plain name')
  const name = exe.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '')
  for (const [re, why] of BLOCK) if (re.test(name)) return block(why)
  if (INTERPRETER.test(name) && (args.some((argument) => INLINE.test(argument)) || args[0] === 'eval')) {
    return block('inline or preloaded code')
  }
  if (/^(npm|pnpm|yarn|bun)$/.test(name) && args[0] !== 'run' && args[0] !== 'test') {
    return block('only "run <script>" and "test" are allowed; use the install tool for packages')
  }
  if (name === 'git' && args.some((argument) => /^(-c|--config-env|--exec-path)/.test(argument) || argument === 'config')) {
    return block('git configuration override')
  }
  return [{ level: 'ask', rule: 'command', reason: `Runs ${name}` }]
}
