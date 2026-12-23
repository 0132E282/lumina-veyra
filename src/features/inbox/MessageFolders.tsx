import { Icon } from '@/components/Icon';

export type MessageFolder = 'messages' | 'strangers';

const folders = [
  { id: 'messages', label: 'Tin nhắn', icon: 'chat' },
  { id: 'strangers', label: 'Tin nhắn người lạ', icon: 'contacts' },
] as const;

export function MessageFolders({ folder, count, onChange }: {
  folder: MessageFolder;
  count: number;
  onChange: (folder: MessageFolder) => void;
}) {
  return <div className="unified-nav-folders message-folders" role="group" aria-label="Thư mục tin nhắn">
    {folders.map(({ id, label, icon }) => (
      <button type="button" key={id} className={'unified-nav-account' + (folder === id ? ' active' : '')}
        aria-pressed={folder === id} title={label} onClick={() => onChange(id)}>
        <Icon name={icon} size={16} />
        <span>{label}</span>
        {id === 'strangers' && count > 0 && <b className="unified-inbox-filter-count">{count}</b>}
      </button>
    ))}
  </div>;
}
