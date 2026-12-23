import { LabelPin, type LabelPins } from '@/features/inbox/ConversationLabels';
import { useId, useRef, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useLabels } from '@/features/inbox/labels';

export type ListFilters = LabelPins & {
  unread: boolean;
  setUnread: (unread: boolean) => void;
  labels: ReadonlySet<string>;
  toggle: (id: string) => void;
  reset: () => void;
  manage: () => void;
  markRead: (ids: string[]) => void;
};

function Menu({ name, trigger, children }: { name: string; trigger: ReactNode; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  return <>
    <button type="button" aria-label={name} popoverTarget={id} onClick={e => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (ref.current) {
        ref.current.style.top = rect.bottom + 5 + 'px';
        ref.current.style.right = Math.max(8, Math.min(window.innerWidth - 232, window.innerWidth - rect.right)) + 'px';
        ref.current.style.maxHeight = window.innerHeight - rect.bottom - 16 + 'px';
      }
    }}>{trigger}</button>
    <div id={id} ref={ref} popover="auto" className="list-filter-menu" aria-label={name}
      onClick={e => { if ((e.target as Element).closest('button:not(.label-pin)')) ref.current?.hidePopover(); }}>
      {children}
    </div>
  </>;
}

export function ThreadFilters({ filters, unreadIds, select, empty, onSyncDetails }: {
  filters: ListFilters; unreadIds: string[]; select: () => void; empty: boolean; onSyncDetails?: () => void;
}) {
  const { labels } = useLabels();
  const count = filters.labels.size;
  return <div className="thread-filters" role="group" aria-label="Lọc hội thoại">
    <button aria-pressed={!filters.unread} onClick={filters.reset}>Tất cả</button>
    <button aria-pressed={filters.unread} onClick={() => filters.setUnread(true)}>Chưa đọc</button>
    <Menu name="Phân loại" trigger={<>{count > 0 && <b className="filter-count">{count}</b>}Phân loại<Icon name="chevron" size={15} /></>}>
      <div className="classification">
        <strong>Theo thẻ phân loại</strong>
        {labels.map(l => <div className="classification-row" key={l.id}>
          <label>
            <input type="checkbox" checked={filters.labels.has(l.id)} onChange={() => filters.toggle(l.id)} />
            <i className="filter-tag" style={{ background: l.color }} />{l.name}
          </label>
          <LabelPin label={l} pinScope={filters.pinScope} togglePin={filters.togglePin} />
        </div>)}
      </div>
      <button onClick={filters.manage}>Quản lý thẻ phân loại</button>
    </Menu>
    <Menu name="Thao tác danh sách" trigger={<Icon name="more" size={20} />}>
      <button disabled={!unreadIds.length} onClick={() => filters.markRead(unreadIds)}>Đánh dấu đã đọc</button>
      <small>Chỉ trong Lumina · {unreadIds.length} hội thoại</small>
      {onSyncDetails && <button onClick={onSyncDetails}>Trạng thái đồng bộ Zalo</button>}
      <button disabled={empty} onClick={select}>Chọn hội thoại</button>
    </Menu>
  </div>;
}

export function LabelShortcuts({ filters }: { filters: ListFilters }) {
  const { labels } = useLabels();
  const pinned = labels.filter(label => label.pinnedIn?.includes(filters.pinScope));
  if (!pinned.length) return null;
  return <div className="unified-nav-folders label-shortcuts" role="group" aria-label="Lọc theo nhãn">
    <button className="unified-nav-account" onClick={filters.manage} aria-label="Quản lý nhãn">
      <strong>Nhãn</strong><Icon name="plus" size={16} />
    </button>
    {pinned.map(label => <button key={label.id} title={label.name}
      className={'unified-nav-account' + (filters.labels.has(label.id) ? ' active' : '')}
      aria-pressed={filters.labels.has(label.id)} onClick={() => filters.toggle(label.id)}>
      <i className="filter-tag" style={{ background: label.color }} /><span>{label.name}</span>
    </button>)}
  </div>;
}
