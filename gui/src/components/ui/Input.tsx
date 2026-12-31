export function Input({ placeholder = 'Enter text' }: { placeholder?: string }) {
  return <input className="ui-input" placeholder={placeholder} />
}
