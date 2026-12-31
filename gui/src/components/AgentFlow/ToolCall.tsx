export function ToolCall({ name = 'Tool' }: { name?: string }) {
  return <code className="tool-call">{name}</code>
}
