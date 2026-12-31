export function ModeItem({ name = 'Default' }: { name?: string }) {
  return <button type="button" className="mode-item">{name}</button>
}
