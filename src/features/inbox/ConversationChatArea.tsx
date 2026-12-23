import { showChatNotice } from '@/features/inbox/ChatNotice';
import { chatScope, entryId, SavedItems, useOrganizer } from '@/features/inbox/ChatOrganizer';
import { useChatBackground, WallpaperLayer } from '@/features/inbox/ChatBackground';
import type { ReactionScope } from '@/features/inbox/reactions';
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { ChatBubble, type ChatMessageBase } from '@/features/inbox/ChatBubble';
import { dayLabel, toMs } from '@/features/inbox/chat-time';

type Props<M extends ChatMessageBase> = {
  backgroundId?: string; backgroundThread?: string;
  reactionScope?: ReactionScope;
  messages: M[];
  /** Changing this (e.g. the selected thread) scrolls the list to the newest message. */
  resetKey: string;
  ariaLabel?: string;
  /** Rendered instead of the messages when set (empty or placeholder states). */
  empty?: ReactNode;
  showSenderNames: boolean;
  renderAvatar: (message: M) => ReactNode;
  renderBody: (message: M) => ReactNode;
  isMedia?: (message: M) => boolean;
  canReply: boolean;
  onReply: (message: M) => void;
  downloadOf?: (message: M) => (() => Promise<void>) | null;
  copyOf: (message: M) => { label: string; run: () => Promise<void> } | null;
  typeLabel: (message: M) => string;
  statusOf?: (message: M) => import('@/features/inbox/message-status.mjs').MessageStatus | null;
};

// Channel-neutral message list: hosts map provider data to these props and own sending and attachments.
export function ConversationChatArea<M extends ChatMessageBase>({ backgroundId, backgroundThread, reactionScope, messages, resetKey, ariaLabel = 'Nội dung hội thoại', empty, showSenderNames, renderAvatar, renderBody, isMedia, canReply, onReply, downloadOf, copyOf, typeLabel, statusOf }: Props<M>) {
  const background = useChatBackground(backgroundId, backgroundThread);
  const scope = chatScope(backgroundId, backgroundThread);
  const pinNote = useRef<(message: ChatMessageBase, anchor: HTMLElement) => void>(null);
  const { pins } = useOrganizer(scope);
  const pinned = useMemo(() => new Set(pins.map(item => item.id)), [pins]);
  function jump(id: string) {
    const index = messages.findIndex(m => entryId(m) === id);
    const row = pane.current?.querySelectorAll('.chat-bubble-row')[index];
    if (!row) { showChatNotice('Tin nhắn chưa được tải. Xem nội dung trong Ghi chú và tin ghim.'); return; }
    row.scrollIntoView({ block: 'center' });
    row.animate([{ backgroundColor: '#fef0bb' }, { backgroundColor: 'transparent' }], 1300);
  }
  const pane = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const previousKey = useRef('');
  const [showJump, setShowJump] = useState(false);
  const grouping = useMemo(() => {
    const same = (a?: M, b?: M) => !!a && !!b && a.self === b.self && a.sender === b.sender && a.senderId === b.senderId && Math.abs(toMs(a.timestamp) - toMs(b.timestamp)) < 5 * 60 * 1000;
    return messages.map((m, i) => ({ first: !same(messages[i - 1], m), last: !same(m, messages[i + 1]) }));
  }, [messages]);
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    const changed = previousKey.current !== resetKey;
    if (changed || nearBottom.current) element.scrollTop = element.scrollHeight;
    if (changed) nearBottom.current = true;
    previousKey.current = resetKey;
  }, [resetKey, messages]);
  const photo = typeof background === 'object' ? background : null;
  return <div className="chat-viewport">
    {photo && <WallpaperLayer value={photo} />}
    {scope && <SavedItems ref={pinNote} key={scope} scope={scope} jump={jump} />}
    <div ref={pane} style={{ backgroundColor: photo ? 'transparent' : typeof background === 'string' ? background : undefined }} className="conversation-chat-area" role="log" aria-label={ariaLabel} aria-live="polite" onScroll={(event) => { const el = event.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setShowJump(!nearBottom.current); }}>
    {empty ?? messages.map((m, index) => <Fragment key={`${m.id}-${index}`}>{(index === 0 || new Date(toMs(m.timestamp)).toDateString() !== new Date(toMs(messages[index - 1]?.timestamp ?? '')).toDateString()) && toMs(m.timestamp) > 0 && <div className="conversation-chat-area-date"><span>{dayLabel(toMs(m.timestamp))}</span></div>}<ChatBubble scope={scope} onPinNote={(message, anchor) => pinNote.current?.(message, anchor)} pinned={!!pins.length && pinned.has(entryId(m))} reactionScope={reactionScope} message={m} first={grouping[index]?.first ?? true} last={grouping[index]?.last ?? true} media={isMedia?.(m) ?? false} showSender={showSenderNames} avatar={renderAvatar(m)} canReply={canReply} onReply={() => onReply(m)} download={downloadOf?.(m) ?? null} copy={copyOf(m)} typeLabel={typeLabel(m)} status={statusOf?.(m) ?? null}>{renderBody(m)}</ChatBubble></Fragment>)}
    {showJump && !empty && messages.length > 0 && <button type="button" className="conversation-chat-area-jump" aria-label="Xuống tin mới nhất" title="Xuống tin mới nhất" onClick={() => pane.current?.scrollTo({ top: pane.current.scrollHeight, behavior: 'smooth' })}><Icon name="chevron" size={20} /></button>}
  </div></div>;
}
