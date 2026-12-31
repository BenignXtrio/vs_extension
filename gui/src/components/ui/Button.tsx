export function Button({ children = 'Button' }: { children?: React.ReactNode }) {
  return <button type="button" className="ui-button">{children}</button>
}
