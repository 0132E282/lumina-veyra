import { Icon } from '@/components/Icon';
import { useChatBackground, WallpaperLayer } from '@/features/inbox/ChatBackground';
import { ChatAreaBoundary } from '@/features/inbox/ChatAreaBoundary';
import { ChatBubble, type ChatMessageBase } from '@/features/inbox/ChatBubble';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { chatScope, entryId, SavedItems, useOrganizer } from '@/features/inbox/ChatOrganizer';
import { dayLabel, toMs } from '@/features/inbox/chat-time';
import { flashRow } from '@/features/inbox/flash-row';
import type { ReactionScope } from '@/features/inbox/reactions';
import { scrollChatToEnd } from '@/features/inbox/scroll-top';
import { nextNearBottom, OPEN_FOLLOW_WINDOW, shouldStick, USER_INPUT_WINDOW } from '@/features/inbox/stick-bottom';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

function lastMessagePosition(messages: readonly ChatMessageBase[]) {
  const tail = messages[messages.length - 1];
  return tail ? { id: String(tail.id), count: messages.length } : null;
}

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
  /** Hiện sau tin cuối, ví dụ tệp đang gửi. */
  tail?: ReactNode;
  isMedia?: (message: M) => boolean;
  isCaptioned?: (message: M) => boolean;
  canReply: boolean;
  onReply: (message: M) => void;
  downloadOf?: (message: M) => (() => Promise<void>) | null;
  copyOf: (message: M) => { label: string; run: () => Promise<void> } | null;
  typeLabel: (message: M) => string;
  statusOf?: (message: M) => import('@/features/inbox/message-status.mjs').MessageStatus | null;
  /** Edit and delete for the user's own messages, where the channel supports them. */
  ownActionsOf?: (
    message: M,
  ) => { edit?: () => void; remove?: () => void; recall?: () => void; recallNote?: string } | null;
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
  tail,
  isMedia,
  isCaptioned,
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
  const content = useRef<HTMLDivElement>(null);
  const previousKey = useRef('');
  const previousLast = useRef<{ id: string; count: number } | null>(null);
  const lastInput = useRef(0);
  const openUntil = useRef(0);
  const userScrolled = useRef(false);
  const touch = () => {
    lastInput.current = Date.now();
    openUntil.current = 0;
  };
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
  // Ảnh cùng người gửi, sát giờ nhau (một lần gửi nhiều ảnh) hiện chung một khung lưới như Zalo.
  const albums = (() => {
    const photo = (message?: (typeof messages)[number] | null) =>
      !!message &&
      message.kind === 'image' &&
      !('sticker' in message && message.sticker) &&
      !message.text.startsWith('[Nhãn dán') &&
      (isMedia?.(message) ?? false) &&
      !(isCaptioned?.(message) ?? false);
    const runs = new Map<number, number>();
    for (let start = 0; start < messages.length;) {
      let end = start;
      while (
        photo(messages[start]) &&
        photo(messages[end + 1]) &&
        messages[end + 1]!.self === messages[start]!.self &&
        messages[end + 1]!.senderId === messages[start]!.senderId &&
        messages[end + 1]!.sender === messages[start]!.sender &&
        Math.abs(toMs(messages[end + 1]!.timestamp) - toMs(messages[end]!.timestamp)) < 10_000
      )
        end++;
      for (let at = start; at <= end; at++) runs.set(at, at === start ? end : -1);
      start = end + 1;
    }
    return runs;
  })();
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    const changed = previousKey.current !== resetKey;
    const tail = messages[messages.length - 1];
    const before = previousLast.current;
    const sent = !!tail?.self && !!before && (before.id !== String(tail.id) || before.count !== messages.length);
    previousLast.current = lastMessagePosition(messages);
    if (changed) {
      nearBottom.current = true;
      userScrolled.current = false;
      openUntil.current = Date.now() + OPEN_FOLLOW_WINDOW;
    }
    if (changed || sent || nearBottom.current) scrollChatToEnd(element, changed || sent);
    if (sent) nearBottom.current = true;
    previousKey.current = resetKey;
    if (!changed) return;
    // WebKit đôi khi bỏ sót việc vẽ vùng cuộn khi scrollTop đổi ngay lúc bố cục: cuộn lại qua hai khung hình để buộc vẽ.
    requestAnimationFrame(() => {
      element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - 2);
      requestAnimationFrame(() => (element.scrollTop = element.scrollHeight));
    });
  }, [resetKey, messages]);
  // Late images, previews and captions grow the content after the scroll: keep following the end unless the user left it.
  useEffect(() => {
    const element = pane.current;
    const inner = content.current;
    if (!element || !inner || !('ResizeObserver' in globalThis)) return;
    let frame = 0;
    const follow = () => {
      const justOpened = Date.now() < openUntil.current;
      if (shouldStick({ nearBottom: nearBottom.current, userScrolled: userScrolled.current, justOpened }))
        element.scrollTop = element.scrollHeight;
    };
    // Gom nhiều lần đổi kích thước trong một khung hình thành một lần cuộn.
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(follow);
    });
    observer.observe(inner);
    observer.observe(element);
    element.addEventListener('load', follow, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener('load', follow, true);
    };
  }, []);
  const photo = typeof background === 'object' ? background : null;
  function renderMessageHistory() {
    return (
      <div ref={content} className={empty ? 'flex min-h-full flex-col [&>*]:flex-1' : '[backface-visibility:hidden]'}>
        <ChatAreaBoundary resetKey={resetKey}>
          {empty}
          {!empty && messages.length === 0 && (
            <p className="m-0 py-10 text-center text-sm text-[#667085] dark:text-(--muted)">
              Chưa có tin nhắn trong hội thoại này
            </p>
          )}
          {!empty &&
            messages.map((messageItem, index) => {
              const albumEnd = albums.get(index) ?? index;
              // Ảnh đã nằm trong khung lưới của tin đầu cụm.
              if (albumEnd < 0) return null;
              return (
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
                    {...(scope && { scope })}
                    onPinNote={(message, anchor) => pinNote.current?.(message, anchor)}
                    pinned={!!pins.length && pinned.has(entryId(messageItem))}
                    reactionScope={reactionScope}
                    message={messageItem}
                    first={grouping[index]?.first ?? true}
                    last={grouping[albumEnd]?.last ?? true}
                    media={isMedia?.(messageItem) ?? false}
                    captioned={isCaptioned?.(messageItem) ?? false}
                    showSender={showSenderNames}
                    avatar={renderAvatar(messageItem)}
                    canReply={canReply}
                    onReply={() => onReply(messageItem)}
                    download={downloadOf?.(messageItem) ?? null}
                    copy={copyOf(messageItem)}
                    typeLabel={typeLabel(messageItem)}
                    ownActions={ownActionsOf?.(messageItem) ?? null}
                    reactions={reactionsOf?.(messageItem) ?? null}
                    status={statusOf?.(messages[albumEnd]!) ?? null}
                  >
                    {albumEnd > index ? (
                      <div className="grid grid-cols-2 gap-1 [&_img]:size-[min(180px,30vw)]! [&_img]:max-w-none! [&_img]:rounded-md! [&_img]:object-cover!">
                        {messages.slice(index, albumEnd + 1).map((item) => (
                          <div key={item.id}>{renderBody(item)}</div>
                        ))}
                      </div>
                    ) : (
                      renderBody(messageItem)
                    )}
                  </ChatBubble>
                </Fragment>
              );
            })}
          {!empty && tail}
        </ChatAreaBoundary>
      </div>
    );
  }
  function renderScrollButton() {
    return (
      !empty &&
      messages.length > 0 && (
        <button
          type="button"
          className={`absolute right-4 bottom-3 z-10 grid size-9 cursor-pointer place-items-center rounded-full border border-[#e4e7ec] bg-white text-[#0068ff] shadow-[0_2px_8px_rgb(16_24_40/18%)] transition-opacity duration-150 motion-reduce:transition-none dark:border-(--line) dark:bg-(--surface) dark:text-(--blue) [.chat-dock-window_&]:right-2.5 [.chat-dock-window_&]:bottom-2 ${showJump ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          aria-label="Xuống tin mới nhất"
          title="Xuống tin mới nhất"
          aria-hidden={!showJump}
          tabIndex={showJump ? 0 : -1}
          onClick={() => pane.current?.scrollTo({ top: pane.current.scrollHeight, behavior: 'smooth' })}
        >
          <Icon name="chevron" size={18} />
        </button>
      )
    );
  }
  return (
    <div className="group/chat relative isolate flex min-h-0 flex-1 flex-col">
      {photo && <WallpaperLayer value={photo} />}
      {scope && <SavedItems ref={pinNote} key={scope} scope={scope} jump={jump} />}
      <div
        ref={pane}
        style={{
          ...((photo || typeof background === 'string') && {
            backgroundColor: photo ? 'transparent' : String(background),
          }),
        }}
        data-chat-area
        className={
          'relative min-h-0 flex-1 overflow-y-auto [will-change:scroll-position] bg-[#eaedf0] px-5 pt-4 pb-4 dark:bg-(--base) dark:text-(--ink) group-has-[[data-pin-strip]]/chat:scroll-pt-[66px] group-has-[[data-pin-strip]]/chat:pt-[66px]! [.chat-dock-window_&]:px-3.5 [.chat-dock-window_&]:pt-2.5 [.chat-dock-window_&]:pb-3'
        }
        role="log"
        aria-label={ariaLabel}
        aria-live="polite"
        onWheel={touch}
        onTouchMove={touch}
        onPointerDown={touch}
        onKeyDown={touch}
        onScroll={(event) => {
          const el = event.currentTarget;
          const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
          const byUser = Date.now() - lastInput.current < USER_INPUT_WINDOW;
          nearBottom.current = nextNearBottom(nearBottom.current, distance, byUser);
          if (byUser) userScrolled.current = !nearBottom.current;
          setShowJump(!nearBottom.current && distance > 160);
        }}
      >
        {/* Khi hiện trạng thái rỗng/khung kết nối, lớp bọc phải cao bằng vùng cuộn: nếu để cao theo nội dung thì `size-full`/`min-h-full` của nó thành 0 và vùng tin trắng xóa. */}
        {renderMessageHistory()}
      </div>
      {renderScrollButton()}
    </div>
  );
}
