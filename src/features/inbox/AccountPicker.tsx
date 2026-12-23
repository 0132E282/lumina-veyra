import { Icon } from '@/components/Icon';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { NavBadge } from '@/features/inbox/NavBadge';

type Account = { id: string; name: string; avatar?: string; connected: boolean; unread: number };

export function AccountPicker({ accounts, selected, onSelect, onAdd, total }: {
  accounts: Account[];
  total: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
}) {
  return <>
    <button type="button" className={'unified-nav-account' + (!selected ? ' active' : '')}
      aria-pressed={!selected} onClick={() => onSelect(null)}>
      <Icon name="contacts" size={18} /><span>Tất cả tài khoản</span><NavBadge count={total} />
    </button>
    {accounts.map(account => <button type="button" key={account.id} title={account.name}
      className={'unified-nav-account' + (selected === account.id ? ' active' : '')}
      aria-pressed={selected === account.id} onClick={() => onSelect(account.id)}>
      <ConversationAvatar key={account.avatar ?? account.id} name={account.name} image={account.avatar} />
      <span>{account.name}</span><NavBadge count={account.unread} />
      {account.connected && <i className="unified-nav-account-dot" role="img" aria-label="Đã kết nối" />}
    </button>)}
    <button type="button" className="unified-nav-account unified-nav-account-add" onClick={onAdd}>
      <Icon name="plus" size={16} /><span>Thêm tài khoản</span>
    </button>
  </>;
}
