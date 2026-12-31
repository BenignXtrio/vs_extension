export function IconButton({ label = 'Action' }: { label?: string }) {
  return <button type="button" className="icon-button" aria-label={label}>{label[0]}</button>
}
