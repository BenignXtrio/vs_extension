export function ChatNotice({ text = 'No new messages' }: { text?: string }) {
  return <div className="chat-notice" role="status">{text}</div>
}
