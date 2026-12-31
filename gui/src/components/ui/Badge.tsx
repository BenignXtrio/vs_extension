export function Badge({ text = 'Badge' }: { text?: string }) {
  return <span className="ui-badge">{text}</span>
}
