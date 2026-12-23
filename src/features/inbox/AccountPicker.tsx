import { Icon } from '@/components/Icon';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { NavBadge } from '@/features/inbox/NavBadge';
import type { ChannelSpace } from '@/features/inbox/channel';

const navBase = "flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left text-[13px] dark:hover:bg-(--raised) dark:hover:text-(--blue) [&_[data-avatar]]:size-[22px] [&_[data-avatar]]:flex-none [&_[data-avatar]]:text-[11px]";
const navIdle = "bg-transparent text-[#475467] hover:bg-[#f2f4f7] dark:text-(--ink)";
const navActive = "bg-[#eaf2ff] font-semibold text-[#175cd3] dark:bg-(--blue-soft) dark:text-(--blue)";

type Account = { id: string; name: string; avatar?: string; connected: boolean; unread: number };

export function AccountPicker({ accounts, selected, onSelect, onAdd, spaces, space, onSpace }: {
  accounts: Account[];
  total?: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  spaces?: ChannelSpace[];
  space?: string | null;
  onSpace?: (space: ChannelSpace) => void;
}) {
  return <>
    <button type="button" className={`${navBase} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${!selected ? navActive : navIdle}`}
      aria-pressed={!selected} onClick={() => onSelect(null)}>
      <Icon name="contacts" size={18} /><span>Tất cả tài khoản</span>
    </button>
    {accounts.map(account => <button type="button" key={account.id} title={account.name}
      className={`${navBase} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${selected === account.id ? navActive : navIdle}`}
      aria-pressed={selected === account.id} onClick={() => onSelect(account.id)}>
      <ConversationAvatar key={account.avatar ?? account.id} name={account.name} image={account.avatar} />
      <span>{account.name}</span><NavBadge count={account.unread} />
      {!account.connected && <span className="ml-auto flex-none text-xs font-semibold text-[#b42318]">Kết nối lại</span>}
    </button>)}
    <button type="button" className={`${navBase} ${navIdle} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) text-[#175cd3]!`} onClick={onAdd}>
      <Icon name="plus" size={16} /><span>Thêm tài khoản</span>
    </button>
    {!!spaces?.length && onSpace && <>
      <p className="m-0 px-2 pt-2 text-xs font-semibold tracking-wide text-[#667085] uppercase dark:text-(--muted)">Máy chủ</p>
      {spaces.map(entry => <button type="button" key={entry.id} title={entry.name}
        className={`${navBase} [&_span:not([data-avatar])]:truncate dark:[&_span]:text-(--muted) ${space === entry.id ? navActive : navIdle}`}
        aria-pressed={space === entry.id} onClick={() => onSpace(entry)}>
        <ConversationAvatar key={entry.icon ?? entry.id} name={entry.name} image={entry.icon} /><span>{entry.name}</span>
      </button>)}
    </>}
  </>;
}
