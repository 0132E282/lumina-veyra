import { Icon } from '@/components/Icon';
import { cleanCallText } from '@/features/inbox/call-text';
import { ChatName, ThreadMeta } from '@/features/inbox/ChatOrganizer';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { LabelChip } from '@/features/inbox/ConversationLabels';
import type { InboxLabel } from '@/features/inbox/labels';
import { GroupAvatar } from '@/features/inbox/GroupAvatar';
import { ThreadMenu, ThreadMoreButton, type ThreadMenuState } from '@/features/inbox/ThreadMenu';
import { timeLabel } from '@/features/inbox/chat-time';
import { legacyLinkText } from '@/features/inbox/MessageLinks';
import type { ThreadPref } from '@/features/inbox/channel';
import type { Thread } from '@/features/inbox/ConversationZaloPersonalView';

export type AccountBadge = { title: string; name: string; image?: string; avatarKey: string };
type ZaloThreadRowProps = {
  item: Thread;
  id: string;
  pref?: ThreadPref | null;
  labels: InboxLabel[];
  active: boolean;
  selecting: boolean;
  checked: boolean;
  accountBadge: AccountBadge | null;
  nameScope?: string | null;
  menu: ThreadMenuState;
  onOpen: () => void;
  onToggleChecked: () => void;
  onDeselect: () => void;
  onManageLabels: () => void;
  onPref: (id: string, patch: ThreadPref) => void;
  historyState?: 'loading' | 'done' | 'partial' | 'error';
};

const row = 'group/thread relative dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)';
const checkbox = 'pointer-events-none absolute top-1/2 left-3.5 z-1 m-0 size-4 -translate-y-1/2 accent-[#175cd3]';
const thread =
  'flex w-full cursor-pointer items-center gap-[11px] border-0 border-b border-[#f2f4f7] px-4 py-3.5 text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#0068ff] max-[700px]:gap-2 max-[700px]:px-2 max-[700px]:py-3 dark:border-(--line) [&_svg]:flex-none [&_svg]:text-[#667085]';
const activeThread = 'bg-[#eff6ff] dark:bg-(--blue-soft) dark:text-(--blue) dark:hover:bg-(--raised)';
const idleThread =
  'bg-transparent hover:bg-[#eff6ff] dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)';

type LastMessage = NonNullable<Thread['last']>;

function contentPreview(message: LastMessage) {
  if (message.kind === 'file' && message.text === 'voice.m4a')
    return (
      <>
        <Icon name="mic" size={14} /> Tin nhắn thoại
      </>
    );
  if (message.text === '[Tệp Zalo chưa được hỗ trợ]' || message.kind === 'file')
    return (
      <>
        <Icon name="paperclip" size={14} /> {message.kind === 'file' ? message.text : 'Tệp đính kèm'}
      </>
    );
  if (message.kind === 'image')
    return (
      <>
        <Icon name="media" size={14} /> {message.text}
      </>
    );
  return cleanCallText(legacyLinkText(message.text));
}

function messagePreview(message: LastMessage) {
  const sender = message.group && message.sender ? message.sender + ': ' : '';
  return (
    <>
      {message.self ? 'Bạn: ' : sender}
      {contentPreview(message)}
    </>
  );
}

function emptyPreview(state: ZaloThreadRowProps['historyState']) {
  if (state === 'done') return 'Đã tải lịch sử nhóm';
  if (state === 'partial') return 'Chưa có tin nhắn';
  return 'Chọn để tải tin nhắn';
}

export function ZaloThreadRow({
  item,
  id,
  pref,
  labels,
  active,
  selecting,
  checked,
  accountBadge,
  nameScope,
  menu,
  onOpen,
  onToggleChecked,
  onDeselect,
  onManageLabels,
  onPref,
  historyState,
}: ZaloThreadRowProps) {
  function handleRowSelectToggle(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onToggleChecked();
  }
  function handleRowContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    menu.open(id, { bottom: event.clientY, right: event.clientX + 190 });
  }
  function handleHidden() {
    if (active) onDeselect();
  }
  function renderAvatar() {
    return (
      <span className="relative flex-none">
        {item.group && !item.avatar ? (
          <GroupAvatar images={item.avatars} count={item.members} />
        ) : (
          <ConversationAvatar key={item.avatar || item.name} name={item.name} image={item.avatar} />
        )}
        {accountBadge && (
          <span
            className="absolute -right-1 -bottom-1 rounded-full border-[1.5px] border-white bg-white leading-[0] shadow-[0_0_0_1px_rgb(16_24_40/10%)] [&_[data-avatar]]:size-[15px]! [&_[data-avatar]]:text-[8px]!"
            title={accountBadge.title}
          >
            {accountBadge.image ? (
              <ConversationAvatar key={accountBadge.avatarKey} name={accountBadge.name} image={accountBadge.image} />
            ) : (
              // Tài khoản chưa có ảnh: dùng logo Zalo thay cho chữ cái.
              <img
                className="block size-[15px] rounded-full object-contain"
                src="/brand-icons/zalo.png"
                alt=""
                draggable={false}
              />
            )}
          </span>
        )}
      </span>
    );
  }
  function renderThreadName() {
    return (
      <span className="flex min-w-0 items-center gap-1">
        <span
          className={
            'min-w-0 flex-[0_1_auto] overflow-hidden text-base text-ellipsis whitespace-nowrap ' +
            (pref?.unread ? 'font-bold text-(--ink)' : 'font-medium text-[#101828] dark:text-(--ink)')
          }
        >
          <ChatName name={item.name} {...(nameScope && { scope: nameScope })} />
          {item.group && (
            <span
              className="ml-1.5 flex-none rounded-lg bg-[#eaf2ff] px-1.5 text-[11px] leading-4 font-semibold text-[#0b5cd5]"
              title="Nhóm"
            >
              Nhóm
            </span>
          )}
        </span>
        {labels.length > 0 && (
          <span className="flex min-w-0 flex-[0_1_auto] gap-1 overflow-hidden">
            {labels.slice(0, 3).map((label) => (
              <LabelChip key={label.id} label={label} />
            ))}
          </span>
        )}
      </span>
    );
  }
  function renderPreview() {
    return (
      <span
        className={
          'overflow-hidden text-sm text-ellipsis whitespace-nowrap [&_svg]:inline-block [&_svg]:align-[-2px] ' +
          (pref?.unread ? 'font-bold text-(--ink)' : 'text-[#667085] dark:text-(--muted)')
        }
      >
        {item.last ? messagePreview(item.last) : emptyPreview(historyState)}
      </span>
    );
  }
  return (
    <div
      className={row + (selecting ? ' cursor-pointer [&>button]:pl-10' : '')}
      {...(selecting && { onClickCapture: handleRowSelectToggle })}
      onContextMenu={handleRowContextMenu}
    >
      {selecting && (
        <input
          type="checkbox"
          className={checkbox}
          checked={checked}
          onChange={() => {}}
          aria-label={`Chọn ${item.name}`}
        />
      )}
      <button
        type="button"
        className={thread + ' ' + (active ? activeThread : idleThread)}
        aria-pressed={active}
        onClick={onOpen}
      >
        {renderAvatar()}
        <span className="grid min-w-0 flex-1 gap-1">
          {renderThreadName()}
          {renderPreview()}
        </span>
        <ThreadMeta
          time={item.last ? timeLabel(item.last.timestamp) : ''}
          pinned={pref?.pinned}
          unread={pref?.unread}
        />
      </button>
      <ThreadMoreButton
        expanded={menu.openId === id}
        onClick={(event) => menu.toggle(id, event.currentTarget.getBoundingClientRect())}
      />
      {menu.openId === id && (
        <ThreadMenu
          id={id}
          pref={pref}
          menu={menu}
          onPref={onPref}
          onHidden={handleHidden}
          onManageLabels={onManageLabels}
        />
      )}
    </div>
  );
}
