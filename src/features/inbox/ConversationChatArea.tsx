import { Icon } from '@/components/Icon';
import { useChatBackground, WallpaperLayer } from '@/features/inbox/ChatBackground';
import { ChatBubble, type ChatMessageBase } from '@/features/inbox/ChatBubble';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { chatScope, entryId, SavedItems, useOrganizer } from '@/features/inbox/ChatOrganizer';
import { dayLabel, toMs } from '@/features/inbox/chat-time';
import { flashRow } from '@/features/inbox/flash-row';
import type { ReactionScope } from '@/features/inbox/reactions';
import { scrollChatToEnd } from '@/features/inbox/scroll-top';
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

type Props<M extends ChatMessageBase> = {
  backgroundId?: string;
  backgroundThread?: string;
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
  /** Edit and delete for the user's own messages, where the channel supports them. */
  ownActionsOf?: (message: M) => { edit?: () => void; remove?: () => void } | null;
  /** Reactions offered on a message, where the channel can leave them. */
  reactionsOf?: (message: M) => { emoji: readonly string[]; pick: (emoji: string) => void } | null;
};

// Channel-neutral message list: hosts map provider data to these props and own sending and attachments.
export function ConversationChatArea<M extends ChatMessageBase>({
  backgroundId,
  backgroundThread,
  reactionScope,
  messages,
  resetKey,
  ariaLabel = 'Nội dung hội thoại',
  empty,
  showSenderNames,
  renderAvatar,
  renderBody,
  isMedia,
  canReply,
  onReply,
  downloadOf,
  copyOf,
  typeLabel,
  statusOf,
  ownActionsOf,
  reactionsOf,
}: Props<M>) {
  const background = useChatBackground(backgroundId, backgroundThread);
  const scope = chatScope(backgroundId, backgroundThread);
  const pinNote = useRef<(message: ChatMessageBase, anchor: HTMLElement) => void>(null);
  const { pins } = useOrganizer(scope);
  const pinned = useMemo(() => new Set(pins.map((item) => item.id)), [pins]);
  function jump(id: string) {
    const index = messages.findIndex((message) => entryId(message) === id);
    const row = pane.current?.querySelectorAll('[data-bubble-row]')[index];
    if (!row) {
      showChatNotice('Tin nhắn chưa được tải. Xem nội dung trong Ghi chú và tin ghim.');
      return;
    }
    row.scrollIntoView({ block: 'center' });
    flashRow(row);
  }
  const pane = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const previousKey = useRef('');
  const [showJump, setShowJump] = useState(false);
  const grouping = useMemo(() => {
    const same = (left?: M, right?: M) =>
      !!left &&
      !!right &&
      left.self === right.self &&
      left.sender === right.sender &&
      left.senderId === right.senderId &&
      Math.abs(toMs(left.timestamp) - toMs(right.timestamp)) < 5 * 60 * 1000;
    return messages.map((message, index) => ({
      first: !same(messages[index - 1], message),
      last: !same(message, messages[index + 1]),
    }));
  }, [messages]);
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    const changed = previousKey.current !== resetKey;
    if (changed || nearBottom.current) scrollChatToEnd(element, changed);
    if (changed) nearBottom.current = true;
    previousKey.current = resetKey;
  }, [resetKey, messages]);
  const photo = typeof background === 'object' ? background : null;
  return (
    <div className="group/chat relative isolate flex min-h-0 flex-1 flex-col">
      {photo && <WallpaperLayer value={photo} />}
      {scope && <SavedItems ref={pinNote} key={scope} scope={scope} jump={jump} />}
      <div
        ref={pane}
        style={{ backgroundColor: photo ? 'transparent' : typeof background === 'string' ? background : undefined }}
        data-chat-area
        className={
          'relative min-h-0 flex-1 overflow-y-auto bg-[#eaedf0] px-5 pt-4 pb-2 dark:bg-(--base) dark:text-(--ink) group-has-[[data-pin-strip]]/chat:scroll-pt-[66px] group-has-[[data-pin-strip]]/chat:pt-[66px]! [.chat-dock-window_&]:px-2.5 [.chat-dock-window_&]:pt-2.5 [.chat-dock-window_&]:pb-1'
        }
        role="log"
        aria-label={ariaLabel}
        aria-live="polite"
        onScroll={(event) => {
          const el = event.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setShowJump(!nearBottom.current);
        }}
      >
        {empty ??
          messages.map((messageItem, index) => (
            <Fragment key={`${messageItem.id}-${index}`}>
              {(index === 0 ||
                new Date(toMs(messageItem.timestamp)).toDateString() !==
                  new Date(toMs(messages[index - 1]?.timestamp ?? '')).toDateString()) &&
                toMs(messageItem.timestamp) > 0 && (
                  <div className="mt-3.5 mb-2.5 flex justify-center">
                    <span className="rounded-full bg-[rgb(102_112_133/35%)] px-3.5 py-[3px] text-xs text-white">
                      {dayLabel(toMs(messageItem.timestamp))}
                    </span>
                  </div>
                )}
              <ChatBubble
                scope={scope}
                onPinNote={(message, anchor) => pinNote.current?.(message, anchor)}
                pinned={!!pins.length && pinned.has(entryId(messageItem))}
                reactionScope={reactionScope}
                message={messageItem}
                first={grouping[index]?.first ?? true}
                last={grouping[index]?.last ?? true}
                media={isMedia?.(messageItem) ?? false}
                showSender={showSenderNames}
                avatar={renderAvatar(messageItem)}
                canReply={canReply}
                onReply={() => onReply(messageItem)}
                download={downloadOf?.(messageItem) ?? null}
                copy={copyOf(messageItem)}
                typeLabel={typeLabel(messageItem)}
                ownActions={ownActionsOf?.(messageItem) ?? null}
                reactions={reactionsOf?.(messageItem) ?? null}
                status={statusOf?.(messageItem) ?? null}
              >
                {renderBody(messageItem)}
              </ChatBubble>
            </Fragment>
          ))}
        {showJump && !empty && messages.length > 0 && (
          <button
            type="button"
            className="sticky bottom-2 mr-1 ml-auto grid size-10 cursor-pointer place-items-center rounded-full border border-[#e4e7ec] bg-white text-[#0068ff] shadow-[0_2px_8px_rgb(16_24_40/18%)]"
            aria-label="Xuống tin mới nhất"
            title="Xuống tin mới nhất"
            onClick={() => pane.current?.scrollTo({ top: pane.current.scrollHeight, behavior: 'smooth' })}
          >
            <Icon name="chevron" size={20} />
          </button>
        )}
      </div>
    </div>
  );
}
