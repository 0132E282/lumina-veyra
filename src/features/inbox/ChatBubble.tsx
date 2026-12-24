import { Icon } from '@/components/Icon';
import { timeLabel, toMs } from '@/features/inbox/chat-time';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { saveMessage } from '@/features/inbox/ChatOrganizer';
import type { MessageStatus } from '@/features/inbox/message-status.mjs';
import { MessageReactions } from '@/features/inbox/MessageReactions';
import type { ReactionScope } from '@/features/inbox/reactions';
import { shareContent } from '@/features/inbox/share';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Nút tròn nổi cạnh bong bóng (trả lời, tải về, thêm); "!" để thắng quy tắc nút toàn cục chưa nằm trong layer.
const toolButton =
  'grid h-8 w-8 cursor-pointer place-items-center rounded-full border border-[#e4e7ec] bg-white p-0 text-[#45618b]! shadow-[0_2px_6px_#0002] enabled:hover:bg-[#eff4ff] enabled:hover:text-(--blue)! disabled:text-[#98a2b3]! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-[#2563eb]! dark:border-[#434651] dark:bg-[#2c2f36] dark:text-(--ink)! dark:shadow-[0_2px_8px_rgba(0,0,0,.6)] dark:enabled:hover:bg-[#383c45] dark:enabled:hover:text-(--blue)! dark:[&_svg]:text-(--ink) [.chat-dock-window_&]:h-6 [.chat-dock-window_&]:w-6';
// Mục trong menu "Thêm"; cỡ chữ/bo góc do từng nút bổ sung.
const menuItem =
  'flex h-auto min-h-[30px] w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-2.5 py-1.5 text-left leading-[inherit]! shadow-none enabled:hover:bg-[#f2f4f7] disabled:cursor-not-allowed focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-[#2563eb]! dark:text-(--ink)! dark:enabled:hover:bg-(--raised) dark:enabled:hover:text-(--blue)! [&_svg]:flex-none [&_svg]:text-[#475467] dark:[&_svg]:text-(--muted)';
const statusPill =
  'absolute right-0 -bottom-[30px] z-[2] rounded-full px-2.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap ';

export type ChatMessageBase = {
  senderColor?: string;
  /** A small label after the sender name ("APP" for a bot). */ senderBadge?: string;
  senderId?: string;
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  self: boolean;
  image?: string;
  reactionToken?: string;
  reactionIcons?: string;
  delivery?: 'sending' | 'failed' | 'preview';
  kind?: 'file' | 'image';
  quotable?: boolean;
};

type Props = {
  scope?: string;
  pinned?: boolean;
  reactionScope?: ReactionScope;
  message: ChatMessageBase;
  first: boolean;
  last: boolean;
  media: boolean;
  showSender: boolean;
  avatar: ReactNode;
  children: ReactNode;
  canReply: boolean;
  onReply: () => void;
  onPinNote: (message: ChatMessageBase, anchor: HTMLElement) => void;
  /** Present when the message has a downloadable attachment. */
  download: (() => Promise<void>) | null;
  /** What "copy" does for this message (text, image, file download); null disables it. */
  copy: { label: string; run: () => Promise<void> } | null;
  typeLabel: string;
  /** Own-message actions the channel offers; each shows only when given. */
  ownActions?: { edit?: () => void; remove?: () => void } | null;
  /** Offered for any message when the channel can leave reactions: the emoji to choose from, and what choosing one does. */
  reactions?: { emoji: readonly string[]; pick: (emoji: string) => void } | null;
  /** Delivery status pill shown under an own message (e.g. "Đã gửi"). */
  status?: MessageStatus | null;
};

// Hai dấu tích sát nhau (đã nhận/đã xem) vẽ bằng SVG để không bị hở như hai ký tự ✓ liền kề.
function StatusTicks({ icon }: { icon: string }) {
  if (icon !== '✓✓') return <span aria-hidden="true">{icon}</span>;
  return (
    <svg
      className="inline-block h-[10px] w-[15px] align-[-1px]"
      viewBox="0 0 16 11"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 6l3.2 3.2L10 2" />
      <path d="M5.6 9.2 6.2 9.8 14.2 2" />
    </svg>
  );
}

export function ChatBubble({
  scope,
  pinned,
  onPinNote,
  reactionScope,
  message,
  first,
  last,
  media,
  showSender,
  avatar,
  children,
  canReply,
  onReply,
  download,
  copy,
  typeLabel,
  ownActions,
  reactions,
  status,
}: Props) {
  const [menu, setMenu] = useState<'closed' | 'actions' | 'details'>('closed');
  const popup = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (menu === 'closed') return;
    const panel = popup.current;
    const anchor = tools.current?.getBoundingClientRect();
    if (panel && anchor && panel.showPopover) {
      Object.assign(panel.style, { position: 'fixed', inset: 'auto', margin: '0', left: '0px', top: '0px' });
      if (!panel.matches(':popover-open')) panel.showPopover();
      const horizontal = Math.max(8, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 8));
      const vertical = anchor.top > panel.offsetHeight + 12 ? anchor.top - panel.offsetHeight - 6 : anchor.bottom + 6;
      Object.assign(panel.style, {
        left: horizontal + 'px',
        top: Math.max(8, Math.min(vertical, window.innerHeight - panel.offsetHeight - 8)) + 'px',
      });
    }
    const dismiss = (event: Event) => {
      if (event.target !== panel) setMenu('closed');
    };
    const close = (event: Event) => {
      if (!tools.current?.contains(event.target as Node)) setMenu('closed');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu('closed');
    };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);
  const token =
    reactionScope?.channel === 'messenger' ? message.reactionToken : /^\d+$/.test(message.id) ? message.id : undefined;
  const ms = toMs(message.timestamp);
  const time = timeLabel(message.timestamp);
  const open = menu !== 'closed';
  const own = message.self;
  const state = message.delivery ?? status?.state;
  const hasStatus = !!(message.delivery || status);
  const failed = own && state === 'failed';
  const bubbleBackground = failed
    ? 'bg-[#fff1f2] text-[#b91c1c]'
    : media
      ? 'bg-transparent'
      : own
        ? 'bg-[#e5efff] dark:bg-[#194473]'
        : 'bg-white dark:bg-(--raised)';
  const pillColor =
    state === 'failed'
      ? 'bg-[#fee2e2] text-[#b91c1c] dark:bg-[#4c1d24] dark:text-[#ff9595]'
      : state === 'preview' || state === 'sending'
        ? 'bg-[#e2e8f0] text-[#334155] dark:bg-[#334155] dark:text-[#e2e8f0]'
        : 'bg-[#475569] text-white dark:bg-[#64748b]';
  // data-bubble-row: JS (ChatHeaderTools, ConversationChatArea) tìm hàng; data-media và data-search-hit là biến thể cho phần tử con qua group-data-*/row.
  return (
    <div
      data-bubble-row
      data-message-id={message.id}
      data-media={media || undefined}
      className={
        'group/row relative flex flex-nowrap items-end gap-2 ' +
        (own ? 'flex-row-reverse justify-start ' : '') +
        (own && last && hasStatus ? 'mb-[34px] ' : 'mb-0.5 has-[[data-visible]]:mb-[9px] ') +
        (first ? 'mt-3.5 first:mt-0' : '')
      }
    >
      {!message.self && (
        <span className="w-9 flex-none self-end [&_[data-avatar]]:h-9! [&_[data-avatar]]:w-9! [&_[data-avatar]]:text-sm! [.chat-dock-window_&]:w-7 [.chat-dock-window_&_[data-avatar]]:h-7! [.chat-dock-window_&_[data-avatar]]:w-7! [.chat-dock-window_&_[data-avatar]]:text-xs!">
          {first && avatar}
        </span>
      )}
      <div
        className={
          'relative max-w-[min(70%,560px)] min-w-0 rounded-lg border-0 text-[#101828] [overflow-wrap:anywhere] dark:text-(--ink) [.chat-dock-window_&]:max-w-[82%] [.chat-dock-window_&]:text-sm group-data-[search-hit]/row:outline-2 group-data-[search-hit]/row:outline-offset-2 group-data-[search-hit]/row:outline-[#175cd3] [&_p]:m-0 [&_p]:text-base [&_p]:leading-[1.45] [&_p]:whitespace-pre-wrap dark:[&_p]:text-(--ink) [&_p_svg]:inline-block [&_p_svg]:align-[-2px] ' +
          (media ? 'p-0 shadow-none ' : 'px-3 pt-2.5 pb-2 shadow-[0_1px_1px_rgb(16_24_40/8%)] ') +
          (own && media ? 'flex flex-col items-end ' : '') +
          bubbleBackground
        }
      >
        {showSender && !message.self && first && (
          <span
            className="mb-0.5 block text-sm font-medium text-[#667085] dark:text-[#a9afb9]"
            style={message.senderColor ? { color: message.senderColor } : undefined}
          >
            {message.sender || 'Người gửi'}
            {message.senderBadge && (
              <b className="ml-1.5 rounded bg-[#5865f2] px-1 align-middle text-[10px] leading-4 font-bold text-white">
                {message.senderBadge}
              </b>
            )}
          </span>
        )}
        {pinned && (
          <span
            className={
              'pointer-events-none absolute z-[1] grid place-items-center rounded-full border text-white [&_svg]:rotate-35 ' +
              (media
                ? 'inset-[8px_auto_auto_8px] size-[26px] border-[#ffffff50] bg-[#101828b8] backdrop-blur-[6px]'
                : 'top-[-6px] size-[22px] border-[#ffffffb3] bg-[#2463df] shadow-[0_2px_5px_#0003] ' +
                  (own ? 'right-auto left-[-7px]' : 'right-[-7px]'))
            }
            title="Tin đã ghim"
          >
            <Icon name="pin" size={15} />
          </span>
        )}
        {children}
        {reactionScope && token && !message.delivery && (
          <MessageReactions
            key={token}
            icons={message.reactionIcons}
            own={own}
            media={media}
            target={{ ...reactionScope, messageId: token }}
          />
        )}
        {time && (
          <time
            className={
              'text-[13px] ' +
              (!last
                ? 'hidden'
                : media
                  ? 'mt-1.5 inline-block rounded-full bg-[rgb(102_112_133/55%)] px-2.5 py-0.5 text-left text-white dark:text-(--muted)'
                  : 'mt-1 block text-left text-[#667085] ' + (own ? 'dark:text-[#b4c3da]' : 'dark:text-[#9aa1ab]'))
            }
          >
            {time}
          </time>
        )}
      </div>
      {message.delivery ? (
        <span role="status" className={statusPill + pillColor}>
          {message.delivery === 'preview'
            ? 'Xem trước'
            : message.delivery === 'failed'
              ? 'Chưa xác nhận gửi'
              : 'Đang gửi…'}
        </span>
      ) : (
        status && (
          <span role="status" aria-label={status.aria} className={statusPill + pillColor}>
            <StatusTicks icon={status.icon} /> {status.label}
          </span>
        )
      )}
      {message.id && !message.delivery && (
        <div
          ref={tools}
          data-msg-tools
          className={
            'relative flex transition-opacity duration-[120ms] focus-within:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100 ' +
            (open ? 'opacity-100 ' : 'opacity-0 ') +
            (media ? 'mb-[34px] gap-1' : 'mb-1.5 gap-1.5 [.chat-dock-window_&]:gap-0.5')
          }
        >
          <button
            type="button"
            className={toolButton}
            aria-label="Trả lời"
            title={!canReply ? 'Kết nối để trả lời' : !message.quotable ? 'Trả lời kèm trích dẫn' : 'Trả lời'}
            disabled={!canReply}
            onClick={onReply}
          >
            <Icon name="reply" size={17} />
          </button>
          {download && (
            <button
              type="button"
              className={toolButton}
              aria-label="Tải về"
              title="Tải về"
              onClick={() => void download().catch(() => showChatNotice('Không tải được tệp.'))}
            >
              <Icon name="download" size={17} />
            </button>
          )}
          <button
            type="button"
            className={toolButton + ' font-bold! tracking-[1px] text-base! leading-none!'}
            aria-label="Thêm"
            aria-haspopup="menu"
            aria-expanded={open}
            title="Thêm"
            onClick={() => setMenu((current) => (current === 'closed' ? 'actions' : 'closed'))}
          >
            <Icon name="more" size={18} />
          </button>
          {open && (
            <div
              ref={popup}
              popover="manual"
              className={
                'absolute bottom-9 z-20 grid h-max max-h-[calc(100dvh-16px)] w-max max-w-[calc(100vw-16px)] min-w-[210px] auto-rows-max content-start gap-0.5 overflow-auto rounded-xl border border-[#e4e7ec] bg-white p-1.5 shadow-[0_8px_24px_rgb(16_24_40/16%)] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) ' +
                (own ? 'right-0 left-auto' : 'left-0')
              }
              role="menu"
            >
              {menu === 'details' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className={
                      menuItem +
                      ' mb-0.5 rounded-[8px_8px_0_0] border-b border-b-[#eaecf0] text-[13px]! font-semibold! text-[#475467]!'
                    }
                    onClick={() => setMenu('actions')}
                  >
                    ‹ Chi tiết tin nhắn
                  </button>
                  <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 px-2.5 py-2 text-[13px] [&_dd]:m-0 [&_dd]:text-[#101828] [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-[#667085]">
                    <dt>Người gửi</dt>
                    <dd>{message.self ? 'Bạn' : message.sender || 'Người gửi'}</dd>
                    <dt>Thời gian</dt>
                    <dd>{ms ? new Date(ms).toLocaleString('vi-VN') : 'Chưa rõ'}</dd>
                    <dt>Loại</dt>
                    <dd>{typeLabel}</dd>
                    <dt>Mã tin</dt>
                    <dd>{message.id}</dd>
                  </dl>
                </>
              ) : (
                <>
                  {reactions && (
                    <div
                      className="flex flex-wrap gap-0.5 border-b border-[#eaecf0] px-1.5 pb-1.5"
                      role="group"
                      aria-label="Thả biểu cảm"
                    >
                      {reactions.emoji.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          className="grid size-8 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-lg hover:bg-[#f2f4f7] dark:hover:bg-(--raised)"
                          aria-label={`Thả ${emoji}`}
                          onClick={() => {
                            setMenu('closed');
                            reactions.pick(emoji);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                    disabled={copy === null}
                    onClick={() => {
                      void copy?.run().then(
                        () => showChatNotice('Đã sao chép.'),
                        () => showChatNotice('Không thực hiện được thao tác.'),
                      );
                      setMenu('closed');
                    }}
                  >
                    <Icon name="copy" size={18} />
                    <span>{copy?.label ?? 'Sao chép tin nhắn'}</span>
                  </button>
                  {(message.image || (!message.kind && message.text.trim())) && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                      onClick={() => {
                        setMenu('closed');
                        void shareContent(message.image ? { src: message.image } : { text: message.text }).then(
                          (note) => {
                            if (note) showChatNotice(note);
                          },
                        );
                      }}
                    >
                      <Icon name="plane" size={18} />
                      <span>Chia sẻ</span>
                    </button>
                  )}
                  {scope && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                        onClick={() => {
                          setMenu('closed');
                          if (pinned) saveMessage(scope, message, 'pins');
                          else if (tools.current) onPinNote(message, tools.current);
                        }}
                      >
                        <Icon name="pin" />
                        <span>{pinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                        onClick={() => {
                          setMenu('closed');
                          saveMessage(scope, message, 'notes');
                        }}
                      >
                        <Icon name="file" />
                        <span>Lưu vào ghi chú</span>
                      </button>
                    </>
                  )}
                  {ownActions?.edit && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                      onClick={() => {
                        setMenu('closed');
                        ownActions.edit?.();
                      }}
                    >
                      <Icon name="file" size={18} />
                      <span>Sửa tin nhắn</span>
                    </button>
                  )}
                  {ownActions?.remove && (
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItem + ' rounded-lg text-sm! text-[#b42318]!'}
                      onClick={() => {
                        setMenu('closed');
                        ownActions.remove?.();
                      }}
                    >
                      <Icon name="trash" size={18} />
                      <span>Xóa tin nhắn</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItem + ' rounded-lg text-sm! text-[#101828]!'}
                    onClick={() => setMenu('details')}
                  >
                    <Icon name="info" size={18} />
                    <span>Xem chi tiết</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
