export function UserBadge({ name = 'User' }: { name?: string }) {
  return <span className="user-badge">{name}</span>
}
