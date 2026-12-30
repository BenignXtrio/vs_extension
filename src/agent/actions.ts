import type { Action } from '../security/types'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseAction(value: unknown): Action | undefined {
  if (!isRecord(value) || typeof value.tool !== 'string') return undefined
  const keys = Object.keys(value).sort()
  switch (value.tool) {
    case 'read':
      if (
        (keys.join(',') === 'path,tool' ||
          keys.join(',') === 'path,startLine,tool' ||
          keys.join(',') === 'endLine,path,tool' ||
          keys.join(',') === 'endLine,path,startLine,tool') &&
        typeof value.path === 'string' &&
        (value.startLine === undefined || (Number.isInteger(value.startLine) && Number(value.startLine) > 0)) &&
        (value.endLine === undefined || (Number.isInteger(value.endLine) && Number(value.endLine) > 0)) &&
        (value.startLine === undefined || value.endLine === undefined || Number(value.endLine) >= Number(value.startLine))
      ) {
        return {
          tool: 'read',
          path: value.path,
          ...(value.startLine === undefined ? {} : { startLine: Number(value.startLine) }),
          ...(value.endLine === undefined ? {} : { endLine: Number(value.endLine) }),
        }
      }
      return undefined
    case 'search':
      if (keys.join(',') === 'query,tool' && typeof value.query === 'string') return { tool: 'search', query: value.query }
      return undefined
    case 'edit':
      if (keys.join(',') === 'find,path,replace,tool' && typeof value.path === 'string' &&
          typeof value.find === 'string' && typeof value.replace === 'string') {
        return { tool: 'edit', path: value.path, find: value.find, replace: value.replace }
      }
      return undefined
    case 'create':
      if (keys.join(',') === 'content,path,tool' && typeof value.path === 'string' && typeof value.content === 'string') {
        return { tool: 'create', path: value.path, content: value.content }
      }
      return undefined
    case 'delete':
      if (keys.join(',') === 'path,tool' && typeof value.path === 'string') return { tool: 'delete', path: value.path }
      return undefined
    case 'run':
      if (typeof value.exe !== 'string' || !Array.isArray(value.args) ||
          !value.args.every((argument) => typeof argument === 'string')) return undefined
      if (value.cwd !== undefined && typeof value.cwd !== 'string') return undefined
      if (keys.join(',') === 'args,cwd,exe,tool' || keys.join(',') === 'args,exe,tool') {
        return value.cwd === undefined
          ? { tool: 'run', exe: value.exe, args: value.args as string[] }
          : { tool: 'run', exe: value.exe, args: value.args as string[], cwd: value.cwd }
      }
      return undefined
    case 'install':
      if (!Array.isArray(value.packages) || !value.packages.every((packageName) => typeof packageName === 'string') ||
          typeof value.dev !== 'boolean') return undefined
      if (keys.join(',') === 'dev,packages,tool') {
        return { tool: 'install', packages: value.packages as string[], dev: value.dev }
      }
      return undefined
    case 'done':
      if (keys.join(',') === 'summary,tool' && typeof value.summary === 'string') return { tool: 'done', summary: value.summary }
      return undefined
    default:
      return undefined
  }
}
