import { Icon } from '@/components/Icon';
import type { ThreadPref } from '@/features/inbox/channel';
import { toggleLabel, useLabels } from '@/features/inbox/labels';
import { useEffect, useRef, useState } from 'react';

const item =
  'cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2.5 text-left text-sm text-[#101828] hover:bg-[#f2f4f7] dark:text-(--muted) dark:hover:bg-(--raised) dark:hover:text-(--blue)';
const labelItem = `${item} flex items-center gap-2`;

type Rect = { bottom: number; right: number };

// State of the "···" menu of a conversation list. The list scrolls and clips its children, so the menu is placed against the viewport.
export function useThreadMenu() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const place = (rect: Rect) =>
    setPos({
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 330)),
      right: Math.max(8, window.innerWidth - rect.right),
    });
  useEffect(() => {
    if (!openId) return;
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) setOpenId(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenId(null);
    };
    const dismiss = () => setOpenId(null);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', dismiss);
    document.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', dismiss);
      document.removeEventListener('scroll', dismiss, true);
    };
  }, [openId]);
  return {
    openId,
    pos,
    ref,
    close: () => setOpenId(null),
    open: (id: string, rect: Rect) => {
      place(rect);
      setOpenId(id);
    },
    toggle: (id: string, rect: Rect) => {
      place(rect);
      setOpenId((current) => (current === id ? null : id));
    },
  };
}
export type ThreadMenuState = ReturnType<typeof useThreadMenu>;

export function ThreadMoreButton({
  expanded,
  onClick,
}: {
  expanded: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className="absolute top-1/2 right-3 hidden size-[26px] -translate-y-1/2 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-[#475467] hover:text-[#101828] focus-visible:grid aria-expanded:grid aria-expanded:text-[#101828] group-hover/thread:grid"
      aria-label="Tùy chọn hội thoại"
      aria-haspopup="menu"
      aria-expanded={expanded}
      onClick={onClick}
    >
      <Icon name="more" size={18} />
    </button>
  );
}

// Pin, mark unread, hide and label a conversation; the same menu for every channel.
export function ThreadMenu({
  id,
  pref,
  menu,
  onPref,
  onHidden,
  onManageLabels,
}: {
  id: string;
  pref: ThreadPref | undefined;
  menu: ThreadMenuState;
  onPref: (id: string, patch: ThreadPref) => void;
  onHidden?: () => void;
  onManageLabels?: () => void;
}) {
  const labelState = useLabels();
  const assigned = labelState.assigned[id] ?? [];
  function togglePinned() {
    onPref(id, { pinned: !pref?.pinned });
    menu.close();
  }
  function toggleUnread() {
    onPref(id, { unread: !pref?.unread });
    menu.close();
  }
  function hideThread() {
    onPref(id, { hiddenAt: Date.now() });
    onHidden?.();
    menu.close();
  }
  function openLabelManager() {
    onManageLabels?.();
    menu.close();
  }
  return (
    <div
      ref={menu.ref}
      className="fixed z-[80] grid max-h-[calc(100vh-16px)] min-w-[190px] overflow-y-auto rounded-xl border border-[#e4e7ec] bg-white p-1.5 shadow-[0_8px_24px_rgb(16_24_40/16%)] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)"
      role="menu"
      style={{ top: menu.pos.top, right: menu.pos.right }}
    >
      <button type="button" className={item} role="menuitem" onClick={togglePinned}>
        {pref?.pinned ? 'Bỏ ghim hội thoại' : 'Ghim hội thoại'}
      </button>
      <button type="button" className={item} role="menuitem" onClick={toggleUnread}>
        {pref?.unread ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc'}
      </button>
      <button type="button" className={item} role="menuitem" onClick={hideThread}>
        Ẩn trò chuyện
      </button>
      <div className="mt-1 grid border-t border-[#eaecf0] pt-1.5" role="group" aria-label="Gắn nhãn">
        <small className="px-3 pt-0.5 pb-1 text-[11px] font-semibold text-[#667085] uppercase">Gắn nhãn</small>
        {labelState.labels.length === 0 && <span className="px-3 py-1 text-[13px] text-[#98a2b3]">Chưa có nhãn</span>}
        {labelState.labels.map((label) => {
          const on = assigned.includes(label.id);
          return (
            <button
              type="button"
              className={labelItem}
              role="menuitemcheckbox"
              aria-checked={on}
              key={label.id}
              onClick={() => toggleLabel(id, label.id)}
            >
              <i
                className="inline-block size-2 flex-none rounded-full"
                style={{ background: label.color }}
                aria-hidden="true"
              />
              <span>{label.name}</span>
              {on && (
                <b className="ml-auto text-[#0068ff]" aria-hidden="true">
                  ✓
                </b>
              )}
            </button>
          );
        })}
        {onManageLabels && (
          <button type="button" className={labelItem} role="menuitem" onClick={openLabelManager}>
            Quản lý nhãn…
          </button>
        )}
      </div>
    </div>
  );
}
