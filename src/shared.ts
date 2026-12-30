import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { diffLines } from 'diff'
import * as vscode from 'vscode'
import type { Action } from './security/types'
export type { Action } from './security/types'

export const MAX_FILES = 30
export const MAX_FILE_BYTES = 200_000
export const MAX_TOTAL_BYTES = 500_000
export const MAX_MATCHING_LINES = 3
export const MAX_SEARCH_RESULTS = 100
export const MAX_MODEL_RESPONSE_BYTES = 1_000_000
export const MAX_ANSWER_CHARS = 10_000
export const MAX_AGENT_STEPS = 100
export const MAX_AGENT_HISTORY_CHARS = 500_000
export const MAX_TOOL_RESULT_CHARS = 200_000
export const MODEL_TIMEOUT_MS = 300_000
export const EXCLUDED_GLOB = '{**/node_modules/**,**/.git/**,**/dist/**,**/.next/**,**/.open-next/**,**/.venv/**,**/build/**,**/.env*}'
export interface WorkspaceRoot {
  folder: vscode.WorkspaceFolder
  prefix: string
}

export interface ProposedFile {
  path: string
  uri: vscode.Uri
  before: string | null
  after: string
  added: number
  removed: number
  deleted?: boolean
  sensitive?: boolean
}

export interface UndoFile {
  uri: vscode.Uri
  before: string | null
  after: string
  deleted?: boolean
}

export interface Proposal {
  id: number
  summary: string
  files: ProposedFile[]
  viewed: Set<string>
  applied: boolean
  incomplete?: boolean
  incompleteReason?: string
}

export type FlowKind = 'thought' | 'search' | 'read' | 'edit' | 'create' | 'delete' | 'run' | 'install' | 'warn' | 'error'
export type FlowStepStatus = 'running' | 'waiting' | 'done' | 'blocked' | 'failed'
export type FlowStatus = 'running' | 'done' | 'failed' | 'stopped'

export interface FlowStep {
  id: number
  kind: FlowKind
  label: string
  detail?: string
  status: FlowStepStatus
  startedAt: number
  durationMs?: number
}

export interface Flow {
  startedAt: number
  closedAt?: number
  status: FlowStatus
  steps: FlowStep[]
  closing?: { kind: 'summary' | 'error' | 'stopped'; text: string }
}

export interface ConversationMessage {
  role: 'user' | 'assistant'
  content: string
  proposalId?: number
  files?: Array<{ path: string; added: number; removed: number; sensitive?: boolean }>
  flow?: Flow
}

export interface AgentFile {
  path: string
  uri: vscode.Uri
  before: string | null
  after: string
  read: boolean
}

export interface PanelState {
  status: string
  error: string
  messages: Array<{
    role: 'user' | 'assistant'
    content: string
    proposalId?: number
    files?: Array<{ path: string; added: number; removed: number; viewed: boolean; sensitive?: boolean }>
    flow?: Flow
  }>
  activeProposalId?: number
  activeProposalApplied: boolean
  busy: boolean
  canApply: boolean
  canUndo: boolean
  attachment?: { name: string }
  changeSet?: {
    id: number
    applied: boolean
    incomplete?: boolean
    incompleteReason?: string
    files: Array<{
      path: string
      name: string
      folder: string
      type: string
      added: number
      removed: number
      viewed: boolean
      sensitive?: boolean
      deleted?: boolean
    }>
    added: number
    removed: number
  }
  approval?: {
    id: string
    tool: string
    evidence: string
    reasons: string[]
  }
}

export function getWorkspaceRoots(): WorkspaceRoot[] {
  const folders = vscode.workspace.workspaceFolders ?? []
  const totals = new Map<string, number>()
  for (const folder of folders) {
    totals.set(folder.name, (totals.get(folder.name) ?? 0) + 1)
  }
  const used = new Map<string, number>()
  return folders.map((folder) => {
    const index = (used.get(folder.name) ?? 0) + 1
    used.set(folder.name, index)
    const name = (totals.get(folder.name) ?? 0) > 1 ? `${folder.name} (${index})` : folder.name
    return { folder, prefix: folders.length > 1 ? name : '' }
  })
}

export function validateRelativePath(value: string): string {
  const normalized = value.replace(/\\/g, '/')
  if (
    !normalized ||
    normalized.length > 1_000 ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    path.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    normalized.includes('\0')
  ) {
    throw new Error(`Unsafe file path: ${value}`)
  }

  const segments = normalized.split('/')
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.toLowerCase() === '.git' ||
        segment.toLowerCase() === 'node_modules' ||
        segment.toLowerCase().startsWith('.env'),
    )
  ) {
    throw new Error(`Unsafe file path: ${value}`)
  }
  return segments.join('/')
}

export function labelForUri(uri: vscode.Uri, roots: WorkspaceRoot[]): string | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(uri)
  if (!folder) return undefined
  const root = roots.find((item) => item.folder.uri.toString() === folder.uri.toString())
  if (!root) return undefined
  const relative =
    uri.scheme === 'file'
      ? path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/')
      : path.posix.relative(folder.uri.path, uri.path)
  if (!relative || relative.startsWith('../') || relative === '..') return undefined
  try {
    const safeRelative = validateRelativePath(relative)
    return root.prefix ? `${root.prefix}/${safeRelative}` : safeRelative
  } catch {
    return undefined
  }
}

export function resolveWorkspacePath(value: string, roots: WorkspaceRoot[]): { uri: vscode.Uri; path: string } {
  const normalized = validateRelativePath(value)
  let root: WorkspaceRoot | undefined
  let relative = normalized
  if (roots.length === 1) {
    root = roots[0]
  } else {
    root = roots.find((candidate) => normalized.startsWith(`${candidate.prefix}/`))
    if (!root) throw new Error(`Path must start with a workspace folder name: ${value}`)
    relative = normalized.slice(root.prefix.length + 1)
  }
  relative = validateRelativePath(relative)
  const uri = vscode.Uri.joinPath(root.folder.uri, ...relative.split('/'))
  if (vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== root.folder.uri.toString()) {
    throw new Error(`Path resolves outside the workspace: ${value}`)
  }
  return { uri, path: normalized }
}

export function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

export async function realPathIfPresent(target: string): Promise<string | undefined> {
  try {
    return await fs.realpath(target)
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return undefined
    throw error
  }
}

export async function assertSafeLocation(uri: vscode.Uri, root: WorkspaceRoot): Promise<void> {
  if (uri.scheme !== root.folder.uri.scheme) throw new Error(`Path resolves outside the workspace: ${uri.path}`)
  if (uri.scheme !== 'file') return

  const rootPath = await fs.realpath(root.folder.uri.fsPath)
  const existingTarget = await realPathIfPresent(uri.fsPath)
  if (existingTarget) {
    if (!isWithin(rootPath, existingTarget)) throw new Error(`Path resolves outside the workspace: ${uri.fsPath}`)
    return
  }

  let ancestor = path.dirname(uri.fsPath)
  while (true) {
    const resolvedAncestor = await realPathIfPresent(ancestor)
    if (resolvedAncestor) {
      const projected = path.resolve(resolvedAncestor, path.relative(ancestor, uri.fsPath))
      if (!isWithin(rootPath, projected)) throw new Error(`Path resolves outside the workspace: ${uri.fsPath}`)
      return
    }
    const parent = path.dirname(ancestor)
    if (parent === ancestor) throw new Error(`Unable to validate workspace path: ${uri.fsPath}`)
    ancestor = parent
  }
}

export function isNotFound(error: unknown): boolean {
  return (
    errorCode(error) === 'ENOENT' ||
    errorCode(error) === 'FileNotFound' ||
    (error instanceof vscode.FileSystemError && error.code === 'FileNotFound')
  )
}

export async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri)
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

export async function readDocumentText(uri: vscode.Uri): Promise<string> {
  const document = await vscode.workspace.openTextDocument(uri)
  return document.getText()
}

export function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]
}

export const close = (a: string, b: string) => {
  const threshold = a.length > 7 ? 2 : 1
  return a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= threshold && distance(a, b) <= threshold)
}

export const tokens = (s: string) =>
  s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3)

export function applyEdits(before: string, edits: { find: string; replace: string }[], file: string): string {
  let text = before.replace(/\r\n/g, '\n')
  for (const edit of edits) {
    const find = edit.find.replace(/\r\n/g, '\n')
    const at = find ? text.indexOf(find) : -1
    if (at < 0) throw new Error(`Text not found in ${file}`)
    if (text.indexOf(find, at + 1) >= 0) throw new Error(`Text is not unique in ${file}`)
    text = text.slice(0, at) + edit.replace.replace(/\r\n/g, '\n') + text.slice(at + find.length)
  }
  return before.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text
}

export function isSearchIgnoredFile(uri: vscode.Uri): boolean {
  const filename = path.posix.basename(uri.path).toLowerCase()
  return filename.endsWith('.lock') || filename.endsWith('.lockb') || /(?:^|-)lock\.[^.]+$/.test(filename) || /\.min\.[^.]+$/.test(filename)
}

export function decodeSearchText(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    if (error instanceof TypeError) return undefined
    throw error
  }
}

export function countChanges(before: string, after: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const part of diffLines(before, after)) {
    if (part.added) added += part.count ?? 0
    if (part.removed) removed += part.count ?? 0
  }
  return { added, removed }
}

export class EmptyModelReplyError extends Error {
  constructor() {
    super('The model returned an empty reply.')
    this.name = 'EmptyModelReplyError'
  }
}

export class InvalidModelJsonError extends Error {
  constructor(description: string) {
    super(`The model returned invalid ${description} JSON.`)
    this.name = 'InvalidModelJsonError'
  }
}

export function parseJson(text: string, description: string): unknown {
  if (!text.trim()) throw new EmptyModelReplyError()

  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) throw new InvalidModelJsonError(description)

  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown
  } catch {
    throw new InvalidModelJsonError(description)
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isAction(value: unknown): value is Action {
  if (!isRecord(value) || typeof value.tool !== 'string') return false
  const exactKeys = (keys: string[]) => Object.keys(value).sort().join(',') === keys.sort().join(',')
  switch (value.tool) {
    case 'search': return exactKeys(['tool', 'query']) && typeof value.query === 'string'
    case 'read': {
      const keys = ['tool', 'path']
      if (value.startLine !== undefined) keys.push('startLine')
      if (value.endLine !== undefined) keys.push('endLine')
      return exactKeys(keys) &&
        typeof value.path === 'string' &&
        (value.startLine === undefined || (Number.isInteger(value.startLine) && Number(value.startLine) > 0)) &&
        (value.endLine === undefined || (Number.isInteger(value.endLine) && Number(value.endLine) > 0)) &&
        (value.startLine === undefined || value.endLine === undefined || Number(value.endLine) >= Number(value.startLine))
    }
    case 'edit': return exactKeys(['tool', 'path', 'find', 'replace']) &&
      typeof value.path === 'string' && typeof value.find === 'string' && typeof value.replace === 'string'
    case 'create': return exactKeys(['tool', 'path', 'content']) &&
      typeof value.path === 'string' && typeof value.content === 'string'
    case 'delete': return exactKeys(['tool', 'path']) && typeof value.path === 'string'
    case 'run': return (exactKeys(['tool', 'exe', 'args']) || exactKeys(['tool', 'exe', 'args', 'cwd'])) &&
      typeof value.exe === 'string' && Array.isArray(value.args) &&
      value.args.every((argument) => typeof argument === 'string') &&
      (value.cwd === undefined || typeof value.cwd === 'string')
    case 'install': return exactKeys(['tool', 'packages', 'dev']) &&
      Array.isArray(value.packages) && value.packages.every((item) => typeof item === 'string') &&
      typeof value.dev === 'boolean'
    case 'done': return exactKeys(['tool', 'summary']) && typeof value.summary === 'string'
    default: return false
  }
}
