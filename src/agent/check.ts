import * as path from 'node:path'
import { builtinModules } from 'node:module'
import ts from 'typescript'

export interface Change {
  path: string
  before: string | null
  after: string | null
}

export interface CodeError {
  file: string
  line: number
  code: number
  message: string
}

const SEMANTIC = new Set([2304, 2305, 2307, 2300, 2451, 2503, 2552, 2613, 2614, 2724, 18004])
const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, '')))
const pathKey = (value: string) => path.resolve(value)
const within = (root: string, candidate: string) => {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function nearestConfigDirectory(root: string, file: string): string {
  let directory = path.dirname(file)
  while (within(root, directory)) {
    if (ts.sys.fileExists(path.join(directory, 'tsconfig.json'))) return directory
    if (directory === root) break
    const parent = path.dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return root
}

function packageName(specifier: string): string | undefined {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#') || specifier.startsWith('node:')) {
    return undefined
  }
  const segments = specifier.split('/')
  const name = specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
  if (!name || BUILTINS.has(name)) return undefined
  return name
}

function declaredInPackageFiles(
  root: string,
  sourcePath: string,
  dependency: string,
  overlay: Map<string, string | null>,
): boolean {
  let directory = path.dirname(sourcePath)
  while (within(root, directory)) {
    const manifest = path.join(directory, 'package.json')
    const key = pathKey(manifest)
    const content = overlay.has(key) ? overlay.get(key) : ts.sys.readFile(manifest)
    if (content) {
      let parsed: unknown
      try {
        parsed = JSON.parse(content) as unknown
      } catch {
        throw new Error(`Cannot validate dependencies: ${manifest} is not valid JSON.`)
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(`Cannot validate dependencies: ${manifest} must contain a JSON object.`)
      }
      const record = parsed as Record<string, unknown>
      for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const values = record[section]
        if (typeof values === 'object' && values !== null && !Array.isArray(values) && dependency in values) return true
      }
    }
    if (directory === root) break
    const parent = path.dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return false
}

function externalImports(source: ts.SourceFile): Array<{ name: string; line: number }> {
  const imports: Array<{ name: string; line: number }> = []
  const add = (literal: ts.Expression | undefined) => {
    if (!literal || (!ts.isStringLiteral(literal) && !ts.isNoSubstitutionTemplateLiteral(literal))) return
    const name = packageName(literal.text)
    if (name) imports.push({ name, line: source.getLineAndCharacterOfPosition(literal.getStart(source)).line + 1 })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier)
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression)
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0])
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') add(node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return imports
}

function diagnosticError(file: string, root: string, source: ts.SourceFile, diagnostic: ts.Diagnostic): CodeError {
  const line = diagnostic.start === undefined ? 1 : source.getLineAndCharacterOfPosition(diagnostic.start).line + 1
  return {
    file: path.relative(root, file).split(path.sep).join('/'),
    line,
    code: diagnostic.code,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
  }
}

function diagnose(
  root: string,
  changes: Change[],
  side: 'before' | 'after',
  libDirectory: string,
): CodeError[] {
  const overlay = new Map(changes.map((change) => [pathKey(change.path), change[side]]))
  const targets = changes
    .filter((change) => change[side] !== null && SOURCE_FILE.test(change.path))
    .map((change) => pathKey(change.path))
  const projects = new Map<string, string[]>()
  for (const target of targets) {
    const configDirectory = nearestConfigDirectory(root, target)
    const files = projects.get(configDirectory) ?? []
    files.push(target)
    projects.set(configDirectory, files)
  }

  const errors: CodeError[] = []
  for (const [configDirectory, projectTargets] of projects) {
    const configPath = path.join(configDirectory, 'tsconfig.json')
    let rawConfig: unknown = {}
    if (ts.sys.fileExists(configPath)) {
      const readResult = ts.readConfigFile(configPath, ts.sys.readFile)
      if (readResult.error) {
        throw new Error(ts.flattenDiagnosticMessageText(readResult.error.messageText, ' '))
      }
      rawConfig = readResult.config ?? {}
    }
    const parsed = ts.parseJsonConfigFileContent(rawConfig, ts.sys, configDirectory, undefined, configPath)
    const configErrors = parsed.errors.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
    if (configErrors.length) {
      throw new Error(ts.flattenDiagnosticMessageText(configErrors[0].messageText, ' '))
    }
    const options: ts.CompilerOptions = {
      ...parsed.options,
      noEmit: true,
      allowJs: true,
      checkJs: true,
      skipLibCheck: true,
      incremental: false,
      composite: false,
      plugins: [],
      jsx: parsed.options.jsx ?? ts.JsxEmit.Preserve,
    }
    const host = ts.createCompilerHost(options)
    const readFile = host.readFile.bind(host)
    const fileExists = host.fileExists.bind(host)
    const directoryExists = host.directoryExists?.bind(host)
    const getSourceFile = host.getSourceFile.bind(host)
    host.readFile = (file) => {
      const key = pathKey(file)
      return overlay.has(key) ? overlay.get(key) ?? undefined : readFile(file)
    }
    host.fileExists = (file) => {
      const key = pathKey(file)
      return overlay.has(key) ? overlay.get(key) !== null : fileExists(file)
    }
    host.directoryExists = (directory) =>
      (directoryExists?.(directory) ?? true) ||
      [...overlay].some(([file, content]) => content !== null && within(pathKey(directory), file))
    host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => {
      const key = pathKey(file)
      if (overlay.has(key)) {
        const content = overlay.get(key)
        if (content === null || content === undefined) return undefined
        return ts.createSourceFile(file, content, languageVersion, true)
      }
      return getSourceFile(file, languageVersion, onError, shouldCreateNewSourceFile)
    }
    host.getDefaultLibFileName = (compilerOptions) =>
      path.join(libDirectory, path.basename(ts.getDefaultLibFilePath(compilerOptions)))

    const declarations = parsed.fileNames.filter((file) => file.endsWith('.d.ts'))
    const rootFiles = [...new Set([...projectTargets, ...declarations])]
    const program = ts.createProgram(rootFiles, options, host)
    for (const target of projectTargets) {
      const source = program.getSourceFile(target)
      if (!source) {
        errors.push({ file: path.relative(root, target).split(path.sep).join('/'), line: 1, code: 0, message: 'File could not be checked.' })
        continue
      }
      const diagnostics = [
        ...program.getSyntacticDiagnostics(source),
        ...program.getSemanticDiagnostics(source).filter((diagnostic) => SEMANTIC.has(diagnostic.code)),
      ]
      errors.push(...diagnostics.map((diagnostic) => diagnosticError(target, root, source, diagnostic)))

      for (const external of externalImports(source)) {
        if (declaredInPackageFiles(root, target, external.name, overlay)) continue
        errors.push({
          file: path.relative(root, target).split(path.sep).join('/'),
          line: external.line,
          code: 90001,
          message: `Module "${external.name}" is not declared in package.json. Use the install tool to add it; installation requires approval.`,
        })
      }
    }
  }
  return errors
}

export function newErrors(root: string, changes: Change[], libDirectory = path.dirname(ts.getDefaultLibFilePath({} as ts.CompilerOptions))): CodeError[] {
  const resolvedRoot = pathKey(root)
  const key = (error: CodeError) => `${error.file}|${error.code}|${error.message}`
  const previous = new Map<string, number>()
  for (const error of diagnose(resolvedRoot, changes, 'before', libDirectory)) {
    previous.set(key(error), (previous.get(key(error)) ?? 0) + 1)
  }
  return diagnose(resolvedRoot, changes, 'after', libDirectory).filter((error) => {
    const count = previous.get(key(error)) ?? 0
    if (count) previous.set(key(error), count - 1)
    return count === 0
  })
}

export function markProposalIncomplete<T extends object>(proposal: T, reason: string): T & {
  incomplete: true
  incompleteReason: string
} {
  return { ...proposal, incomplete: true, incompleteReason: reason.slice(0, 8_000) }
}
