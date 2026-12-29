import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import type { ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { toMs } from '@/features/inbox/chat-time';
import { MailHtmlFrame } from '@/features/mail/MailHtmlFrame';
import { useState } from 'react';

const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function MailCard({
  message,
  thread,
  account,
  accountName,
}: {
  message: ChannelMessage;
  thread: ChannelThread;
  account: string;
  accountName: string;
}) {
  const [open, setOpen] = useState(false);
  const info = message.mailInfo;
  const to = message.self ? info?.to || thread.name : accountName;
  const date = dateTime.format(new Date(toMs(message.timestamp)));
  function renderMailBody() {
    return (
      <div className="mt-3 border-t border-[#f2f4f7] pt-3 text-sm leading-[1.55] [overflow-wrap:anywhere] [&_p]:mb-2 [&_p]:whitespace-pre-wrap">
        {message.html ? (
          <MailHtmlFrame html={message.html} account={account} sender={message.self ? '' : (info?.from ?? '')} />
        ) : message.id.startsWith('preview-') ? (
          <div className="grid gap-2">
            <div className="line-clamp-4 whitespace-pre-wrap text-[#475467] dark:text-(--muted)">
              <ChannelMessageBody message={message} />
            </div>
            <span className="flex items-center gap-2 text-xs text-[#667085] dark:text-(--muted)" role="status">
              <i
                className="size-3 animate-spin rounded-full border-2 border-[#d0d5dd] border-t-[#175cd3]"
                aria-hidden="true"
              />
              Đang tải nội dung thư…
            </span>
          </div>
        ) : (
          <ChannelMessageBody message={message} />
        )}
        {!!info?.attachments.length && (
          <ul
            className="mt-3 mb-0 flex list-none flex-wrap gap-2 border-t border-[#f2f4f7] px-0 pt-3 pb-0 dark:border-white/12"
            aria-label="Tệp đính kèm"
          >
            {info.attachments.map((item, index) => (
              <li
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#e4e7ec] bg-white px-2.5 py-1.5 text-[13px] text-[#344054] dark:border-white/16 dark:bg-white/6 dark:text-[#e4e7ec]"
                key={`${item.name}-${index}`}
              >
                <Icon name="paperclip" size={14} />
                <span className="truncate" title={item.name}>
                  {item.name}
                </span>
                <small className="flex-none text-[#667085] dark:text-[#98a2b3]">{size(item.size)}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <article className="rounded-xl border border-[#e4e7ec] bg-white px-[18px] py-3.5">
      <header className="flex items-center gap-3">
        <ConversationAvatar name={message.sender || thread.name} />
        <div className="grid min-w-0 flex-1 gap-px">
          <strong className="overflow-hidden text-sm text-ellipsis whitespace-nowrap text-[#101828]">
            {message.self ? 'Bạn' : message.sender || thread.name}
          </strong>
          <small className="text-xs text-[#667085]">
            <button
              type="button"
              className="group inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-inherit [font:inherit]"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              Đến: {message.self ? to : 'tôi'}{' '}
              <Icon
                name="chevron"
                size={12}
                className="transition-transform duration-[120ms] group-aria-expanded:rotate-180"
              />
            </button>
          </small>
        </div>
        <time className="text-xs text-[#667085]">{date}</time>
      </header>
      {open && (
        <dl className="mt-2.5 mr-0 mb-0 ml-12 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 rounded-lg bg-[#f9fafb] px-3 py-2 text-xs text-[#475467] [overflow-wrap:anywhere] dark:bg-white/6 dark:text-[#d0d5dd] [&_dd]:m-0 [&_dt]:text-[#667085] dark:[&_dt]:text-[#98a2b3]">
          <dt>Từ</dt>
          <dd>{info?.from || message.sender}</dd>
          <dt>Đến</dt>
          <dd>{message.self ? to : info?.to || accountName}</dd>
          <dt>Ngày</dt>
          <dd>{date}</dd>
        </dl>
      )}
      {renderMailBody()}
    </article>
  );
}

// Reading pane for a mail conversation: subject, then one card per message (sender, date, recipient, body), like a mail client.
export function MailReader({
  thread,
  messages,
  accountName,
  onReply,
}: {
  thread: ChannelThread;
  messages: ChannelMessage[];
  accountName: string;
  onReply: () => void;
}) {
  const subject = thread.preview.split(' - ')[0] || thread.name;
  return (
    <div
      className="flex min-h-0 flex-auto flex-col gap-3 overflow-y-auto bg-[#f4f5f7] px-5 pt-3.5 pb-5 text-inherit dark:bg-(--surface) dark:text-(--ink)"
      aria-label="Nội dung thư"
    >
      <div className="sticky -top-3.5 z-[1] -mx-5 -mt-3.5 flex items-center gap-3 bg-[#f4f5f7] px-5 pt-3.5 pb-2.5 dark:bg-(--surface)">
        <h2
          className="m-0 min-w-0 flex-1 truncate text-[19px] font-semibold text-[#101828] dark:text-(--ink)"
          title={subject}
        >
          {subject}
        </h2>
        <button
          type="button"
          className={
            ui.btnSecondary +
            ' inline-flex min-h-10 flex-none items-center gap-1.5 rounded-lg px-3! text-[13px]! font-semibold whitespace-nowrap text-[#175cd3]! hover:bg-[#eff6ff]!'
          }
          onClick={onReply}
        >
          <Icon name="reply" size={15} /> Trả lời
        </button>
      </div>
      {messages.map((message, index) => (
        <MailCard
          key={`${message.id}-${index}`}
          message={message}
          thread={thread}
          account={thread.accountId}
          accountName={accountName}
        />
      ))}
    </div>
  );
}
