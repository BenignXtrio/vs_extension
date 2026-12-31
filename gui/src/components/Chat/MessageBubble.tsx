export function MessageBubble({ role = 'assistant' }: { role?: 'user' | 'assistant' }) {
  return <article className={`message-bubble ${role}`}>{role} message</article>
}
