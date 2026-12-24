import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { LabelPin, type LabelPins } from '@/features/inbox/ConversationLabels';
import { useLabels } from '@/features/inbox/labels';
import { useId, useRef, type ReactNode } from 'react';

const tabBase =
  'flex cursor-pointer items-center gap-1 bg-transparent p-0 text-sm font-medium whitespace-nowrap text-inherit hover:text-(--blue) has-[+:popover-open]:text-(--blue)';
const tab = `${tabBase} h-[42px] border-0 border-b-2 border-transparent aria-pressed:border-current aria-pressed:font-semibold aria-pressed:text-(--blue)`;
const menuClass =
  'fixed inset-auto m-0 w-[min(224px,calc(100vw-16px))] overflow-auto rounded-xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_6px_20px_#0003] [&_button]:flex [&_button]:w-full [&_button]:cursor-pointer [&_button]:items-center [&_button]:gap-2 [&_button]:rounded-[7px] [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-2.5 [&_button]:py-[9px] [&_button]:text-left [&_button]:text-sm [&_button]:font-medium [&_button]:text-inherit [&_button]:[overflow-wrap:anywhere] [&_button:is(:hover,:focus-visible,[aria-pressed=true]):enabled]:bg-(--blue-soft) [&_button:is(:hover,:focus-visible,[aria-pressed=true]):enabled]:text-(--blue) [&_button:disabled]:cursor-default [&_button:disabled]:opacity-55 [&_button:last-child]:border-t [&_button:last-child]:border-(--line)';
const tag = 'inline-block h-3 w-4 flex-none rounded-xs [clip-path:polygon(0_0,70%_0,100%_50%,70%_100%,0_100%)]';

export type ListFilters = LabelPins & {
  unread: boolean;
  setUnread: (unread: boolean) => void;
  /** Only conversations with several people; omitted for a channel that has no groups. */
  group: boolean;
  setGroup?: (group: boolean) => void;
  /** Only conversations where somebody tagged the user; omitted for a channel that has no tags. */
  mention?: boolean;
  setMention?: (mention: boolean) => void;
  labels: ReadonlySet<string>;
  toggle: (id: string) => void;
  reset: () => void;
  manage: () => void;
  markRead: (ids: string[]) => void;
};

function Menu({
  name,
  trigger,
  children,
  className,
}: {
  name: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={name}
        popoverTarget={id}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (ref.current) {
            ref.current.style.top = rect.bottom + 5 + 'px';
            ref.current.style.right =
              Math.max(8, Math.min(window.innerWidth - 232, window.innerWidth - rect.right)) + 'px';
            ref.current.style.maxHeight = window.innerHeight - rect.bottom - 16 + 'px';
          }
        }}
      >
        {trigger}
      </button>
      <div
        id={id}
        ref={ref}
        popover="auto"
        className={menuClass}
        aria-label={name}
        onClick={(event) => {
          if ((event.target as Element).closest('button:not(.label-pin)')) ref.current?.hidePopover();
        }}
      >
        {children}
      </div>
    </>
  );
}

export function ThreadFilters({
  filters,
  unreadIds,
  select,
  empty,
  onSyncDetails,
  plain = false,
}: {
  filters: ListFilters;
  unreadIds: string[];
  select: () => void;
  empty: boolean;
  onSyncDetails?: () => void;
  /** A list that is not sorted by labels or groups (the channels of one server): only the all/unread tabs and the list actions stay. */
  plain?: boolean;
}) {
  const { labels } = useLabels();
  const count = filters.labels.size;
  return (
    <div
      className="flex min-h-[42px] items-center gap-[clamp(6px,1vw,14px)] border-b border-(--line) px-3"
      role="group"
      aria-label="Lọc hội thoại"
    >
      <button
        className={tab}
        aria-pressed={!filters.unread && !filters.group && !filters.mention}
        onClick={filters.reset}
      >
        Tất cả
      </button>
      <button className={tab} aria-pressed={filters.unread} onClick={() => filters.setUnread(true)}>
        Chưa đọc
      </button>
      {filters.setMention && (
        <button className={tab} aria-pressed={!!filters.mention} onClick={() => filters.setMention?.(!filters.mention)}>
          Được tag
        </button>
      )}
      {filters.setGroup && !plain && (
        <button className={tab} aria-pressed={filters.group} onClick={() => filters.setGroup?.(!filters.group)}>
          Nhóm
        </button>
      )}
      {!plain && (
        <Menu
          name="Phân loại"
          className={`${tab} ml-auto`}
          trigger={
            <>
              {count > 0 && <b className="rounded-xl bg-(--blue) px-[5px] py-px text-[11px] text-white">{count}</b>}Phân
              loại
              <Icon name="chevron" size={15} />
            </>
          }
        >
          <div className="grid px-0 pt-0.5 pb-1.5 text-sm">
            <strong className="px-1.5 pt-[3px] pb-[7px] font-medium">Theo thẻ phân loại</strong>
            {labels.map((line) => (
              <div
                className="flex items-center [&_button.label-pin]:grid [&_button.label-pin]:size-[30px] [&_button.label-pin]:flex-none [&_button.label-pin]:place-items-center [&_button.label-pin]:rounded-[7px] [&_button.label-pin]:border-0! [&_button.label-pin]:bg-transparent [&_button.label-pin]:p-0 [&_button.label-pin]:text-(--muted) [&_button.label-pin:is(:hover,[aria-pressed=true])]:bg-(--blue-soft) [&_button.label-pin:is(:hover,[aria-pressed=true])]:text-(--blue)"
                key={line.id}
              >
                <label className="flex min-h-[38px] min-w-0 flex-1 cursor-pointer items-center gap-[11px] rounded-[7px] px-[9px] py-1.5 [overflow-wrap:anywhere] focus-within:bg-(--blue-soft) hover:bg-(--blue-soft)">
                  <input
                    className="m-0 size-4 flex-none accent-(--blue)"
                    type="checkbox"
                    checked={filters.labels.has(line.id)}
                    onChange={() => filters.toggle(line.id)}
                  />
                  <i className={tag} style={{ background: line.color }} />
                  {line.name}
                </label>
                <LabelPin label={line} pinScope={filters.pinScope} togglePin={filters.togglePin} />
              </div>
            ))}
          </div>
          <button className="justify-center" onClick={filters.manage}>
            Quản lý thẻ phân loại
          </button>
        </Menu>
      )}
      <Menu
        name="Thao tác danh sách"
        className={`${plain ? 'ml-auto ' : ''}${tabBase} size-7 justify-center border-0 rounded-full hover:bg-(--blue-soft) has-[+:popover-open]:bg-(--blue-soft)`}
        trigger={<Icon name="more" size={20} />}
      >
        <button disabled={!unreadIds.length} onClick={() => filters.markRead(unreadIds)}>
          Đánh dấu đã đọc
        </button>
        <small className="block px-2.5 pb-2 text-xs text-(--muted)">
          Chỉ trong Lumina · {unreadIds.length} hội thoại
        </small>
        {onSyncDetails && <button onClick={onSyncDetails}>Trạng thái đồng bộ Zalo</button>}
        <button disabled={empty} onClick={select}>
          Chọn hội thoại
        </button>
      </Menu>
    </div>
  );
}

export function LabelShortcuts({ filters }: { filters: ListFilters }) {
  const { labels } = useLabels();
  const pinned = labels.filter((label) => label.pinnedIn?.includes(filters.pinScope));
  if (!pinned.length) return null;
  return (
    <div
      className="mt-1.5 grid gap-0.5 border-t border-[#eaecf0] pt-1.5 [&>button:first-child]:justify-between"
      role="group"
      aria-label="Lọc theo nhãn"
    >
      <button
        className={`${ui.navBase} ${ui.navAvatar} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${ui.navIdle}`}
        onClick={filters.manage}
        aria-label="Quản lý nhãn"
      >
        <strong>Nhãn</strong>
        <Icon name="plus" size={16} />
      </button>
      {pinned.map((label) => (
        <button
          key={label.id}
          title={label.name}
          className={`${ui.navBase} ${ui.navAvatar} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${filters.labels.has(label.id) ? ui.navActive : ui.navIdle}`}
          aria-pressed={filters.labels.has(label.id)}
          onClick={() => filters.toggle(label.id)}
        >
          <i className={`${tag} h-[11px]! w-3.5!`} style={{ background: label.color }} />
          <span>{label.name}</span>
        </button>
      ))}
    </div>
  );
}
