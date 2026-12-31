export function AttachmentChip({ name = 'Attachment' }: { name?: string }) {
  return <span className="attachment-chip">{name} <button type="button" aria-label="Remove">x</button></span>
}
