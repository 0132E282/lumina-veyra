import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import type { ThreadPref } from '@/features/inbox/channel';
import { toggleLabel, useLabels } from '@/features/inbox/labels';

type Rect = { bottom: number; right: number };

// State of the "···" menu of a conversation list. The list scrolls and clips its children, so the menu is placed against the viewport.
export function useThreadMenu() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const place = (rect: Rect) => setPos({ top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 330)), right: Math.max(8, window.innerWidth - rect.right) });
  useEffect(() => {
    if (!openId) return;
    const close = (event: Event) => { if (!ref.current?.contains(event.target as Node)) setOpenId(null); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenId(null); };
    const dismiss = () => setOpenId(null);
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', onKey); window.addEventListener('resize', dismiss); document.addEventListener('scroll', dismiss, true);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', dismiss); document.removeEventListener('scroll', dismiss, true); };
  }, [openId]);
  return {
    openId, pos, ref,
    close: () => setOpenId(null),
    open: (id: string, rect: Rect) => { place(rect); setOpenId(id); },
    toggle: (id: string, rect: Rect) => { place(rect); setOpenId((current) => current === id ? null : id); },
  };
}
export type ThreadMenuState = ReturnType<typeof useThreadMenu>;

export function ThreadMoreButton({ expanded, onClick }: { expanded: boolean; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  return <button type="button" className="inbox-thread-more" aria-label="Tùy chọn hội thoại" aria-haspopup="menu" aria-expanded={expanded} onClick={onClick}><Icon name="more" size={18} /></button>;
}

// Pin, mark unread, hide and label a conversation; the same menu for every channel.
export function ThreadMenu({ id, pref, menu, onPref, onHidden, onManageLabels }: { id: string; pref: ThreadPref | undefined; menu: ThreadMenuState; onPref: (id: string, patch: ThreadPref) => void; onHidden?: () => void; onManageLabels?: () => void }) {
  const labelState = useLabels();
  return <div ref={menu.ref} className="inbox-thread-menu" role="menu" style={{ top: menu.pos.top, right: menu.pos.right }}>
    <button type="button" role="menuitem" onClick={() => { onPref(id, { pinned: !pref?.pinned }); menu.close(); }}>{pref?.pinned ? 'Bỏ ghim hội thoại' : 'Ghim hội thoại'}</button>
    <button type="button" role="menuitem" onClick={() => { onPref(id, { unread: !pref?.unread }); menu.close(); }}>{pref?.unread ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc'}</button>
    <button type="button" role="menuitem" onClick={() => { onPref(id, { hiddenAt: Date.now() }); onHidden?.(); menu.close(); }}>Ẩn trò chuyện</button>
    <div className="inbox-thread-menu-section" role="group" aria-label="Gắn nhãn"><small>Gắn nhãn</small>
      {labelState.labels.length === 0 && <span className="inbox-thread-menu-empty">Chưa có nhãn</span>}
      {labelState.labels.map((label) => { const on = (labelState.assigned[id] ?? []).includes(label.id); return <button type="button" role="menuitemcheckbox" aria-checked={on} key={label.id} onClick={() => toggleLabel(id, label.id)}><i className="label-dot" style={{ background: label.color }} aria-hidden="true" /><span>{label.name}</span>{on && <b aria-hidden="true">✓</b>}</button>; })}
      {onManageLabels && <button type="button" role="menuitem" onClick={() => { onManageLabels(); menu.close(); }}>Quản lý nhãn…</button>}
    </div>
  </div>;
}
