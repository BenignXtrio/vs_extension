export type Action =
  | { tool: 'read'; path: string; startLine?: number; endLine?: number }
  | { tool: 'search'; query: string }
  | { tool: 'edit'; path: string; find: string; replace: string }
  | { tool: 'create'; path: string; content: string }
  | { tool: 'delete'; path: string }
  | { tool: 'run'; exe: string; args: string[]; cwd?: string }
  | { tool: 'install'; packages: string[]; dev: boolean }
  | { tool: 'done'; summary: string }

export type Level = 'allow' | 'ask' | 'block'

export interface Finding {
  level: Level
  rule: string
  reason: string
}

export interface Decision {
  level: Level
  findings: Finding[]
}
