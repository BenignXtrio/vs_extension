export function Card({ title = 'Card' }: { title?: string }) {
  return <article className="ui-card"><h3>{title}</h3></article>
}
