import * as fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import * as path from 'node:path'
import type { Action } from '../security/types'
import { checkPath } from '../security/detect/paths'
import { searchFiles, type SearchCandidate } from './search'

export interface StagedFile {
  before: string | null
  after: string
  read: boolean
  diskBefore?: string
}

export class FileTools {
  constructor(private readonly root: string, private readonly staged: Map<string, StagedFile>) {}

  async read(action: Extract<Action, { tool: 'read' }>): Promise<string> {
    const target = path.resolve(this.root, action.path)
    const staged = this.staged.get(action.path)
    if (staged) return staged.after
    const text = await fs.readFile(target, 'utf8')
    this.staged.set(action.path, { before: text, after: text, read: true, diskBefore: text })
    return text
  }

  async search(action: Extract<Action, { tool: 'search' }>): Promise<string> {
    const directories = [this.root]
    const candidates: SearchCandidate[] = []
    while (directories.length) {
      const directory = directories.pop()
      if (!directory) continue
      let entries: Dirent[]
      try {
        entries = await fs.readdir(directory, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const name = entry.name.toLowerCase()
        if (
          name === '.git' ||
          name === 'node_modules' ||
          name === '.next' ||
          name === 'dist' ||
          name === 'build' ||
          name.startsWith('.env')
        ) continue
        const full = path.join(directory, entry.name)
        if (entry.isDirectory()) {
          directories.push(full)
          continue
        }
        if (!entry.isFile()) continue
        const rel = path.relative(this.root, full).split(path.sep).join('/')
        const staged = this.staged.get(rel)
        candidates.push({
          path: rel,
          stagedContent: staged?.after,
          size: async () => (await fs.stat(full)).size,
          read: () => fs.readFile(full),
        })
      }
    }
    return searchFiles(candidates, {
      checkPath: async (filePath) => (await checkPath(this.root, filePath)).length === 0,
      matchesLine: (line) => line.toLowerCase().includes(action.query.toLowerCase()),
    })
  }

  async edit(action: Extract<Action, { tool: 'edit' }>): Promise<string> {
    const staged = this.staged.get(action.path)
    if (!staged?.read) throw new Error(`Read ${action.path} before editing it.`)
    const at = staged.after.indexOf(action.find)
    if (at < 0) throw new Error(`Text not found in ${action.path}`)
    if (staged.after.indexOf(action.find, at + 1) >= 0) throw new Error(`Text is not unique in ${action.path}`)
    staged.after = staged.after.slice(0, at) + action.replace + staged.after.slice(at + action.find.length)
    return `Edited ${action.path}.`
  }

  async create(action: Extract<Action, { tool: 'create' }>): Promise<string> {
    const target = path.resolve(this.root, action.path)
    try {
      await fs.lstat(target)
      throw new Error(`${action.path} already exists`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    this.staged.set(action.path, { before: null, after: action.content, read: false })
    return `Created ${action.path}.`
  }

  async delete(action: Extract<Action, { tool: 'delete' }>): Promise<string> {
    const target = path.resolve(this.root, action.path)
    const stat = await fs.lstat(target)
    if (!stat.isFile()) throw new Error('Only single files may be deleted')
    await fs.unlink(target)
    this.staged.delete(action.path)
    return `Deleted ${action.path}.`
  }
}
