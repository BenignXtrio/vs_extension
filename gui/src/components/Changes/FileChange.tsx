export function FileChange({ name = 'file.ts' }: { name?: string }) {
  return <div className="file-change"><span>M</span>{name}</div>
}
