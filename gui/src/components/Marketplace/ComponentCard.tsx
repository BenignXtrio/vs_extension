export function ComponentCard({ name = 'Component' }: { name?: string }) {
  return <article className="component-card"><strong>{name}</strong><button type="button">Install</button></article>
}
