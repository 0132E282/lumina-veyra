import { ChatName, ThreadMeta } from '@/features/inbox/ChatOrganizer';
import { cleanCallText } from '@/features/inbox/call-text';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { GroupAvatar } from '@/features/inbox/GroupAvatar';
import type { ChannelThread } from '@/features/inbox/channel';
import { listTimeLabel } from '@/features/inbox/chat-time';

const base =
  'flex w-full cursor-pointer items-center gap-[11px] border-0 border-b border-[#f2f4f7] px-4 py-3.5 text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#0068ff] max-[700px]:gap-2 max-[700px]:px-2 max-[700px]:py-3 dark:border-(--line) [&_svg]:flex-none [&_svg]:text-[#667085]';
const selectedStyle = 'bg-[#eff6ff] dark:bg-(--blue-soft) dark:text-(--blue) dark:hover:bg-(--raised)';
const idleStyle =
  'bg-transparent hover:bg-[#eff6ff] dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)';

// One conversation of a ChannelController in a list: avatar with the owning account's badge, name, preview, time and pin.
export function ChannelThreadItem({
  showSpace,
  thread,
  pinned,
  scope,
  owner,
  channelLabel,
  selected,
  unread,
  onClick,
  onMarkRead,
}: {
  /** Name the server next to a channel (when the list is not already inside one server). */ showSpace?: boolean;
  thread: ChannelThread;
  pinned?: boolean;
  scope?: string | null;
  owner?: { name: string; avatar?: string } | null;
  channelLabel?: string;
  selected?: boolean;
  unread: boolean;
  onClick: () => void;
  onMarkRead?: () => void;
}) {
  // A channel of a server is a slim one-line row, like the channel list of the service itself.
  if (thread.space) return renderChannelRow();
  function renderChannelRow() {
    return (
      <button
        type="button"
        className={`flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border-0 px-3 py-1 text-left text-[15px] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#0068ff] ${selected ? 'bg-[#e4ecfb] font-semibold text-[#175cd3] dark:bg-(--blue-soft) dark:text-(--blue)' : `bg-transparent hover:bg-[#f2f4f7] dark:hover:bg-(--raised) ${unread ? 'font-bold text-[#101828] dark:text-(--ink)' : 'text-[#475467] dark:text-(--muted)'}`}`}
        aria-pressed={selected}
        onClick={() => {
          if (unread) onMarkRead?.();
          onClick();
        }}
      >
        <span className="w-4 flex-none text-center text-lg leading-none font-medium opacity-70" aria-hidden="true">
          {thread.thread || thread.depth ? '\u21B3' : '#'}
        </span>
        <span className="min-w-0 flex-1 truncate">
          <ChatName name={thread.name} scope={scope} />
          {showSpace && thread.spaceName && (
            <span className="ml-1.5 text-xs font-normal text-[#667085] dark:text-(--muted)">{thread.spaceName}</span>
          )}
        </span>
        {unread && <i className="size-2 flex-none rounded-full bg-[#175cd3]" role="img" aria-label="Chưa đọc" />}
      </button>
    );
  }
  function renderAvatar() {
    return (
      <span className="relative flex-none">
        {thread.group && !thread.avatar ? (
          <GroupAvatar images={thread.avatars} count={thread.members} />
        ) : (
          <ConversationAvatar name={thread.name} image={thread.avatar} />
        )}
        {owner && (
          <span
            className="absolute -right-1 -bottom-1 rounded-full border-[1.5px] border-white bg-white leading-[0] shadow-[0_0_0_1px_rgb(16_24_40/10%)] [&_[data-avatar]]:size-[15px] [&_[data-avatar]]:text-[8px]"
            title={owner.name}
          >
            <ConversationAvatar name={owner.name} image={owner.avatar} />
          </span>
        )}
      </span>
    );
  }
  function renderThreadName() {
    return (
      <span
        className={`flex min-w-0 items-center text-base whitespace-nowrap ${unread ? 'font-bold text-(--ink)' : 'font-medium text-[#101828] dark:text-(--ink)'}`}
      >
        <span className="min-w-0 truncate">
          <ChatName name={thread.name} scope={scope} />
        </span>
        {thread.group && (
          <span
            className="ml-1.5 flex-none rounded-lg bg-[#eaf2ff] px-1.5 text-[11px] leading-4 font-semibold text-[#0b5cd5]"
            title={thread.members ? `Nhóm · ${thread.members} thành viên` : 'Nhóm'}
          >
            {thread.members ? `Nhóm · ${thread.members}` : 'Nhóm'}
          </span>
        )}
        {channelLabel && <span className="flex-none font-normal text-[#667085]">&nbsp;· {channelLabel}</span>}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${base} ${selected ? selectedStyle : idleStyle}`}
      aria-pressed={selected}
      onClick={() => {
        if (unread) onMarkRead?.();
        onClick();
      }}
    >
      {renderAvatar()}
      <span className="grid min-w-0 flex-1 gap-1">
        {renderThreadName()}
        <span
          className={`overflow-hidden text-sm text-ellipsis whitespace-nowrap [&_svg]:inline-block [&_svg]:align-[-2px] ${unread ? 'font-bold text-(--ink)' : 'text-[#667085] dark:text-(--muted)'}`}
        >
          {cleanCallText(thread.preview)}
        </span>
      </span>
      <ThreadMeta
        time={thread.timestamp ? listTimeLabel(String(thread.timestamp)) : ''}
        pinned={pinned}
        unread={unread}
      />
    </button>
  );
}
