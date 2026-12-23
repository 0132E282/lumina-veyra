import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { toMs } from '@/features/inbox/chat-time';
import type { ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { MailHtmlFrame } from '@/features/mail/MailHtmlFrame';
import '@/features/mail/mail-reader.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function MailCard({ m, thread, account, accountName }: { m: ChannelMessage; thread: ChannelThread; account: string; accountName: string }) {
  const [open, setOpen] = useState(false);
  const info = m.mailInfo;
  const to = m.self ? info?.to || thread.name : accountName;
  const date = dateTime.format(new Date(toMs(m.timestamp)));
  return <article className="mail-card">
    <header className="mail-card-header">
      <ConversationAvatar name={m.sender || thread.name} />
      <div className="mail-card-from">
        <strong>{m.self ? 'Bạn' : m.sender || thread.name}</strong>
        <small><button type="button" className="mail-card-to" aria-expanded={open} onClick={() => setOpen(!open)}>Đến: {m.self ? to : 'tôi'} <Icon name="chevron" size={12} /></button></small>
      </div>
      <time>{date}</time>
    </header>
    {open && <dl className="mail-card-details">
      <dt>Từ</dt><dd>{info?.from || m.sender}</dd>
      <dt>Đến</dt><dd>{m.self ? to : info?.to || accountName}</dd>
      <dt>Ngày</dt><dd>{date}</dd>
    </dl>}
    <div className="mail-card-body">
      {m.html ? <MailHtmlFrame html={m.html} account={account} sender={m.self ? '' : info?.from ?? ''} /> : <ChannelMessageBody message={m} />}
      {!!info?.attachments.length && <ul className="mail-attachments" aria-label="Tệp đính kèm">
        {info.attachments.map((a, i) => <li key={`${a.name}-${i}`}><Icon name="paperclip" size={14} /><span title={a.name}>{a.name}</span><small>{size(a.size)}</small></li>)}
      </ul>}
    </div>
  </article>;
}

// Reading pane for a mail conversation: subject, then one card per message (sender, date, recipient, body), like a mail client.
export function MailReader({ thread, messages, accountName, onReply }: { thread: ChannelThread; messages: ChannelMessage[]; accountName: string; onReply: () => void }) {
  const subject = thread.preview.split(' - ')[0] || thread.name;
  return <div className="mail-reader" aria-label="Nội dung thư">
    <div className="mail-reader-bar">
      <h2 title={subject}>{subject}</h2>
      <button type="button" className="chat-secondary-button" onClick={onReply}><Icon name="reply" size={15} /> Trả lời</button>
    </div>
    {messages.map((m, index) => <MailCard key={`${m.id}-${index}`} m={m} thread={thread} account={thread.accountId} accountName={accountName} />)}
  </div>;
}
