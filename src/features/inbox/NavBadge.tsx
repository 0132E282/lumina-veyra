// Unread counter next to a channel or account in the inbox navigation.
export function NavBadge({ count, live }: { count: number; live?: boolean }) {
  if (count <= 0) return null;
  return <b className="unified-nav-badge" {...(live ? { role: 'status' } : {})} aria-label={`${count} chưa đọc`}>{count > 99 ? '99+' : count}</b>;
}
