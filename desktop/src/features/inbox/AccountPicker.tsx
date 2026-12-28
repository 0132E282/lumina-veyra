import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { NavBadge } from '@/features/inbox/NavBadge';
import type { ChannelSpace } from '@/features/inbox/channel';

type Account = { id: string; name: string; avatar?: string; connected: boolean; unread: number };

export function AccountPicker({
  accounts,
  selected,
  onSelect,
  onAdd,
  spaces,
  space,
  onSpace,
}: {
  accounts: Account[];
  total?: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  spaces?: ChannelSpace[];
  space?: string | null;
  onSpace?: (space: ChannelSpace) => void;
  /** Channel key used to look up Lumina-only account modes (e.g. read-only). */
}) {
  return (
    <>
      <button
        type="button"
        className={`${ui.navBase} ${ui.navAvatar} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${!selected ? ui.navActive : ui.navIdle}`}
        aria-pressed={!selected}
        onClick={() => onSelect(null)}
      >
        <Icon name="contacts" size={18} />
        <span>Tất cả tài khoản</span>
      </button>
      {accounts.map((account) => (
        <button
          type="button"
          key={account.id}
          title={account.name}
          className={`${ui.navBase} ${ui.navAvatar} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${selected === account.id ? ui.navActive : ui.navIdle}`}
          aria-pressed={selected === account.id}
          onClick={() => onSelect(account.id)}
        >
          <ConversationAvatar key={account.avatar ?? account.id} name={account.name} image={account.avatar} />
          <span>{account.name}</span>
          <NavBadge count={account.unread} />
          {!account.connected && (
            <span className="ml-auto flex-none text-xs font-semibold text-[#b42318]">Kết nối lại</span>
          )}
        </button>
      ))}
      <button
        type="button"
        className={`${ui.navBase} ${ui.navAvatar} ${ui.navIdle} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) text-[#175cd3]!`}
        onClick={onAdd}
      >
        <Icon name="plus" size={16} />
        <span>Thêm tài khoản</span>
      </button>
      {!!spaces?.length && onSpace && (
        <>
          <p className="m-0 px-2 pt-2 text-xs font-semibold tracking-wide text-[#667085] uppercase dark:text-(--muted)">
            Máy chủ
          </p>
          {spaces.map((entry) => (
            <button
              type="button"
              key={entry.id}
              title={entry.name}
              className={`${ui.navBase} ${ui.navAvatar} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${space === entry.id ? ui.navActive : ui.navIdle}`}
              aria-pressed={space === entry.id}
              onClick={() => onSpace(entry)}
            >
              <ConversationAvatar key={entry.icon ?? entry.id} name={entry.name} image={entry.icon} />
              <span>{entry.name}</span>
            </button>
          ))}
        </>
      )}
    </>
  );
}
