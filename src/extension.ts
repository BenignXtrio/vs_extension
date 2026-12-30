import * as vscode from 'vscode'
import { SearcheekCodeProvider } from './panel/provider'
import { configureLogger, formatEntry } from './logger'

export function activate(context: vscode.ExtensionContext) {
  const channel = vscode.window.createOutputChannel('Searcheek Code', { log: true })
  context.subscriptions.push(channel)
  configureLogger({
    level: 'debug',
    sink: (entry) => channel[entry.level](formatEntry(entry)),
  })
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider<vscode.TreeItem>('searcheek.home', {
      getTreeItem: (item) => item,
      getChildren: () => [],
    }),
  )
  const changed = new vscode.EventEmitter<void>()
  const provider = new SearcheekCodeProvider(context)
  const mcpRegistration = vscode.lm.registerMcpServerDefinitionProvider('searcheek', {
    onDidChangeMcpServerDefinitions: changed.event,
    provideMcpServerDefinitions: () => {
      const url = vscode.workspace
        .getConfiguration('searcheek')
        .get<string>('serverUrl', 'https://searcheek.com/api/mcp')
      return [new vscode.McpHttpServerDefinition('Searcheek', vscode.Uri.parse(url))]
    },
  })

  context.subscriptions.push(
    changed,
    mcpRegistration,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('searcheek.serverUrl')) changed.fire()
    }),
    vscode.workspace.registerTextDocumentContentProvider('searcheek-diff', {
      provideTextDocumentContent: (uri) => {
        const content = provider.getDiffContent(uri)
        if (content === undefined) throw new Error(`Diff content is no longer available: ${uri.path}`)
        return content
      },
    }),
    vscode.window.registerWebviewViewProvider('searcheek.code', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  )
}

