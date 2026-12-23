import { saveMessage } from '@/features/inbox/ChatOrganizer';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { shareContent } from '@/features/inbox/share';
import { MessageReactions } from '@/features/inbox/MessageReactions';
import type { ReactionScope } from '@/features/inbox/reactions';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import '@/features/inbox/chat-bubble-status.css';
import type { MessageStatus } from '@/features/inbox/message-status.mjs';
import { timeLabel, toMs } from '@/features/inbox/chat-time';

export type ChatMessageBase = { senderId?: string; id: string; sender: string; text: string; timestamp: string; self: boolean; image?: string; reactionToken?: string; reactionIcons?: string; delivery?: 'sending' | 'failed' | 'preview'; kind?: 'file' | 'image'; quotable?: boolean };

type Props = {
  scope?: string; pinned?: boolean;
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
  /** Delivery status pill shown under an own message (e.g. "Đã gửi"). */
  status?: MessageStatus | null;
};

export function ChatBubble({ scope, pinned, onPinNote, reactionScope, message, first, last, media, showSender, avatar, children, canReply, onReply, download, copy, typeLabel, status }: Props) {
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
      const x = Math.max(8, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 8));
      const y = anchor.top > panel.offsetHeight + 12 ? anchor.top - panel.offsetHeight - 6 : anchor.bottom + 6;
      Object.assign(panel.style, { left: x + 'px',
        top: Math.max(8, Math.min(y, window.innerHeight - panel.offsetHeight - 8)) + 'px' });
    }
    const dismiss = (event: Event) => { if (event.target !== panel) setMenu('closed'); };
    const close = (event: Event) => { if (!tools.current?.contains(event.target as Node)) setMenu('closed'); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu('closed'); };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', dismiss, true); document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', onKey); };
  }, [menu]);
  const token = reactionScope?.channel === 'messenger' ? message.reactionToken : /^\d+$/.test(message.id) ? message.id : undefined;
  const ms = toMs(message.timestamp);
  const time = timeLabel(message.timestamp);
  const open = menu !== 'closed';
  return <div className={'chat-bubble-row' + (message.self ? ' own' : '') + (first ? ' first' : '') + (last ? ' last' : '') + (media ? ' media' : '')}>
    {!message.self && <span className="chat-bubble-avatar">{first && avatar}</span>}
    <div className="chat-bubble">
      {showSender && !message.self && first && <span className="chat-bubble-sender">{message.sender || 'Người gửi'}</span>}
      {pinned && <span className="message-pin" title="Tin đã ghim"><Icon name="pin" size={15} /></span>}
      {children}
      {reactionScope && token && !message.delivery && <MessageReactions key={token} icons={message.reactionIcons} target={{ ...reactionScope, messageId: token }} />}
      {time && <time>{time}</time>}
    </div>
    {message.delivery
      ? <span role="status" className={`chat-bubble-status ${message.delivery}`}>{message.delivery === 'preview' ? 'Xem trước' : message.delivery === 'failed' ? 'Chưa xác nhận gửi' : 'Đang gửi…'}</span>
      : status && <span role="status" aria-label={status.aria} className={`chat-bubble-status ${status.state}`}><span aria-hidden="true">{status.icon}</span> {status.label}</span>}
    {message.id && !message.delivery && <div ref={tools} className={'chat-bubble-tools' + (open ? ' open' : '')}>
      <button type="button" aria-label="Trả lời" title={!canReply ? 'Kết nối để trả lời' : !message.quotable ? 'Trả lời kèm trích dẫn' : 'Trả lời'} disabled={!canReply} onClick={onReply}><Icon name="reply" size={17} /></button>
      {download && <button type="button" aria-label="Tải về" title="Tải về" onClick={() => void download().catch(() => showChatNotice('Không tải được tệp.'))}><Icon name="download" size={17} /></button>}
      <button type="button" aria-label="Thêm" aria-haspopup="menu" aria-expanded={open} title="Thêm" onClick={() => setMenu((current) => current === 'closed' ? 'actions' : 'closed')}><Icon name="more" size={18} /></button>
      {open && <div ref={popup} popover="manual" className="chat-bubble-menu" role="menu">
        {menu === 'details' ? <>
          <button type="button" role="menuitem" className="chat-bubble-menu-back" onClick={() => setMenu('actions')}>‹ Chi tiết tin nhắn</button>
          <dl className="chat-bubble-details"><dt>Người gửi</dt><dd>{message.self ? 'Bạn' : message.sender || 'Người gửi'}</dd><dt>Thời gian</dt><dd>{ms ? new Date(ms).toLocaleString('vi-VN') : 'Chưa rõ'}</dd><dt>Loại</dt><dd>{typeLabel}</dd><dt>Mã tin</dt><dd>{message.id}</dd></dl>
        </> : <>
          <button type="button" role="menuitem" disabled={copy === null} onClick={() => { void copy?.run().then(() => showChatNotice('Đã sao chép.'), () => showChatNotice('Không thực hiện được thao tác.')); setMenu('closed'); }}><Icon name="copy" size={18} /><span>{copy?.label ?? 'Sao chép tin nhắn'}</span></button>
          {(message.image || (!message.kind && message.text.trim())) && <button type="button" role="menuitem" onClick={() => {
            setMenu('closed');
            void shareContent(message.image ? { src: message.image } : { text: message.text }).then(note => { if (note) showChatNotice(note); });
          }}><Icon name="plane" size={18} /><span>Chia sẻ</span></button>}
          {scope && <>
            <button type="button" role="menuitem" onClick={() => { setMenu('closed'); if (pinned) saveMessage(scope, message, 'pins'); else if (tools.current) onPinNote(message, tools.current); }}><Icon name="pin" /><span>{pinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn'}</span></button>
            <button type="button" role="menuitem" onClick={() => { setMenu('closed'); saveMessage(scope, message, 'notes'); }}><Icon name="file" /><span>Lưu vào ghi chú</span></button>
          </>}
          <button type="button" role="menuitem" onClick={() => setMenu('details')}><Icon name="info" size={18} /><span>Xem chi tiết</span></button>
        </>}
      </div>}
    </div>}
  </div>;
}
