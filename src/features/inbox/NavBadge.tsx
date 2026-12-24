import { memo } from 'react';

// Unread counter next to a channel or account in the inbox navigation.
export const NavBadge = memo(function NavBadge({ count, live }: { count: number; live?: boolean }) {
  if (count <= 0) return null;
  return (
    <b
      className="ml-auto min-w-[18px] rounded-full bg-[#f04438] px-1.5 text-center text-[11px] leading-[18px] font-semibold text-white"
      {...(live ? { role: 'status' } : {})}
      aria-label={`${count} chưa đọc`}
    >
      {count > 99 ? '99+' : count}
    </b>
  );
});
