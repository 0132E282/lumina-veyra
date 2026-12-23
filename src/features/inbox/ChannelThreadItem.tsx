import { ChatName, ThreadMeta } from '@/features/inbox/ChatOrganizer';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { listTimeLabel } from '@/features/inbox/chat-time';
import type { ChannelThread } from '@/features/inbox/channel';

// One conversation of a ChannelController in a list: avatar with the owning account's badge, name, preview, time and pin.
export function ChannelThreadItem({ thread, pinned, scope, owner, channelLabel, selected, unread, onClick, onMarkRead }: { thread: ChannelThread; pinned?: boolean; scope?: string; owner?: { name: string; avatar?: string } | null; channelLabel?: string; selected?: boolean; unread: boolean; onClick: () => void; onMarkRead?: () => void }) {
  return <button type="button" className={'inbox-thread' + (selected ? ' selected' : '') + (unread ? ' marked-unread' : '')} aria-pressed={selected} onClick={() => { if (unread) onMarkRead?.(); onClick(); }}>
    <span className="inbox-thread-avatar"><ConversationAvatar name={thread.name} image={thread.avatar} />{owner && <span className="inbox-thread-account-avatar" title={owner.name}><ConversationAvatar name={owner.name} image={owner.avatar} /></span>}</span>
    <span className="inbox-thread-content"><span className="inbox-thread-title"><ChatName name={thread.name} scope={scope} />{channelLabel && <span className="inbox-thread-channel"> · {channelLabel}</span>}</span><span className="inbox-thread-preview">{thread.preview}</span></span>
    <ThreadMeta time={thread.timestamp ? listTimeLabel(String(thread.timestamp)) : ''} pinned={pinned} unread={unread} />
  </button>;
}
