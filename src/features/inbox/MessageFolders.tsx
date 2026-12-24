import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';

export type MessageFolder = 'messages' | 'strangers';

// "Nhóm" is the messages folder narrowed to group chats; it sits between the two real folders.
type Entry = 'messages' | 'groups' | 'strangers';
const folders = [
  { id: 'messages', label: 'Tin nhắn', icon: 'chat' },
  { id: 'groups', label: 'Nhóm', icon: 'contacts' },
  { id: 'strangers', label: 'Tin nhắn người lạ', icon: 'contacts' },
] as const;

export function MessageFolders({
  folder,
  count,
  groupOnly,
  onChange,
}: {
  folder: MessageFolder;
  count: number;
  groupOnly: boolean;
  onChange: (folder: MessageFolder, groupOnly: boolean) => void;
}) {
  const active: Entry = folder === 'strangers' ? 'strangers' : groupOnly ? 'groups' : 'messages';
  return (
    <div
      className="mt-1.5 grid gap-0.5 border-t border-[#eaecf0] pt-1.5 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)"
      role="group"
      aria-label="Thư mục tin nhắn"
    >
      {folders.map(({ id, label, icon }) => (
        <button
          type="button"
          key={id}
          className={`${ui.navBase} ${ui.navAvatar} [&>span]:leading-[1.35] [&>svg]:flex-none dark:[&_span]:text-(--muted) ${active === id ? ui.navActive : ui.navIdle}`}
          aria-pressed={active === id}
          title={label}
          onClick={() => onChange(id === 'strangers' ? 'strangers' : 'messages', id === 'groups')}
        >
          <Icon name={icon} size={16} />
          <span>{label}</span>
          {id === 'strangers' && count > 0 && (
            <b className="ml-auto min-w-[18px] self-center rounded-full bg-[#eaf2ff] px-[5px] text-center text-[11px] leading-[18px] text-[#175cd3]">
              {count}
            </b>
          )}
        </button>
      ))}
    </div>
  );
}
