import { MessageLinks } from './MessageLinks';
import { Icon } from '@/components/Icon';
import type { ChannelMessage } from '@/features/inbox/channel';
import { ChatBubbleQuote, splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { ChatSticker } from '@/features/inbox/ChatSticker';
import { ClickableImage } from '@/features/inbox/ClickableImage';
import { TextFileCard } from '@/features/inbox/TextFileCard';
import { FileTypeBadge } from '@/features/inbox/ConversationAssets';
import { flashRow } from '@/features/inbox/flash-row';
import { RichMessageText } from '@/features/inbox/RichMessageText';
import { openExternalLink } from '@/shared/external-link';
import { sanitizeEmailHtml } from '@/shared/safe-content';

/** Scrolls the loaded message with this id into view and flashes it. */
function jumpToMessage(id: string, fromId: string) {
  const row = document.querySelector(`[data-bubble-row][data-message-id="${CSS.escape(id)}"]`);
  if (!row) {
    showChatNotice('Tin nhắn được trả lời chưa được tải.');
    return;
  }
  row.scrollIntoView({ block: 'center' });
  flashRow(row);
  // Lets the chat offer a way back to the message that was answering.
  window.dispatchEvent(new CustomEvent('lumina:jumped-to-reply', { detail: { fromId } }));
}

function messagePictures(messageItem: ChannelMessage) {
  return (
    <>
      {messageItem.images && (
        <div className="my-1 grid w-[min(420px,60vw)] grid-cols-2 gap-1">
          {messageItem.images.map((source, index) => (
            <ClickableImage
              key={index}
              src={source}
              alt={`Ảnh ${index + 1}`}
              className="aspect-square w-full rounded-lg object-cover"
            />
          ))}
        </div>
      )}
      {!messageItem.images && messageItem.image && (
        <ClickableImage
          className={
            messageItem.text.trim()
              ? 'my-0.5 block h-auto max-h-[350px] w-auto max-w-[min(420px,100%)] rounded-[10px]'
              : 'size-[84px] rounded-md object-cover group-data-[media]/row:block group-data-[media]/row:h-auto group-data-[media]/row:max-h-[420px] group-data-[media]/row:w-auto group-data-[media]/row:max-w-[min(320px,46vw)] group-data-[media]/row:rounded-lg group-data-[media]/row:border group-data-[media]/row:border-[rgb(16_24_40/8%)] group-data-[media]/row:shadow-[0_1px_3px_rgb(16_24_40/15%)]'
          }
          src={messageItem.image}
          alt="Ảnh đính kèm"
        />
      )}
    </>
  );
}

function messageText(messageItem: ChannelMessage, text: string) {
  return (
    (messageItem.text || (!messageItem.image && !messageItem.rich && !messageItem.files?.length)) &&
    (messageItem.rich ? (
      <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        <RichMessageText text={text} mentions={messageItem.mentions} />
      </div>
    ) : !messageItem.kind && !messageItem.embeds?.length ? (
      <MessageLinks text={text} />
    ) : (
      <p>
        {messageItem.kind && !messageItem.image && (
          <Icon name={messageItem.kind === 'image' ? 'media' : 'paperclip'} size={15} />
        )}{' '}
        {text}
      </p>
    ))
  );
}

// Body of one message of a ChannelController conversation: sanitized email HTML, or a photo and/or text.
export function ChannelMessageBody({
  message: messageItem,
  textFileCards = false,
  onDownloadFile,
  brightText = false,
}: {
  message: ChannelMessage;
  textFileCards?: boolean;
  onDownloadFile?: () => Promise<void>;
  brightText?: boolean;
}) {
  if (messageItem.html)
    return (
      <div
        className="text-sm leading-normal [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4,h5,h6)]:m-[10px_0_6px] [&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.3] [&_:is(table,thead,tbody,tfoot,tr,center,section,article,header,footer,figure)]:block [&_:is(td,th)]:mr-2.5 [&_:is(td,th)]:inline-block [&_:is(td,th)]:max-w-full [&_:is(td,th)]:align-top [&_hr]:my-2.5 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-[#e4e7ec] [&_p]:m-[0_0_8px]"
        dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(messageItem.html).html }}
      />
    );
  if (messageItem.sticker) return <ChatSticker src={messageItem.image} />;
  const quote = splitQuotedText(messageItem.text);
  const pictures = messagePictures(messageItem);
  const textBody = messageText(messageItem, quote?.body ?? messageItem.text);
  function renderTextBody() {
    return brightText && textBody ? (
      <div className="dark:text-[#f8fafc] dark:[&_p]:text-[#f8fafc]!">{textBody}</div>
    ) : (
      textBody
    );
  }
  function renderQuote() {
    return (
      <>
        {messageItem.reply && (
          <ChatBubbleQuote
            sender={messageItem.reply.sender}
            {...(messageItem.reply.targetId && {
              onJump: () => jumpToMessage(messageItem.reply!.targetId!, messageItem.id),
            })}
          >
            {messageItem.reply.text}
          </ChatBubbleQuote>
        )}
        {quote && <ChatBubbleQuote sender={quote.sender}>{quote.quote}</ChatBubbleQuote>}
      </>
    );
  }
  return (
    <>
      {renderQuote()}
      {!messageItem.rich && pictures}
      {renderTextBody()}
      {messageItem.rich && pictures}
      {messageItem.files?.map((name, index) =>
        textFileCards && /\.txt$/i.test(name) ? (
          <TextFileCard
            key={index}
            name={name}
            size={messageItem.fileSizes?.[index] || 'Kích thước chưa rõ'}
            {...(index === 0 && { onDownload: onDownloadFile })}
          />
        ) : (
          <div
            key={index}
            className="mt-1 flex max-w-[min(360px,100%)] items-center gap-2.5 rounded-lg border border-[#d0d5dd] bg-[#f9fafb] px-3 py-2 text-sm dark:border-(--line) dark:bg-(--raised)"
          >
            <FileTypeBadge name={name} compact />
            <span className="grid min-w-0">
              <span className="truncate font-medium" title={name}>
                {name}
              </span>
              {messageItem.fileSizes?.[index] && (
                <small className="text-xs text-[#667085] dark:text-[#9aa1ab]">{messageItem.fileSizes[index]}</small>
              )}
            </span>
          </div>
        ),
      )}
      {!!messageItem.reactions?.length && (
        <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5" aria-label="Biểu cảm">
          {messageItem.reactions.map((reaction) => (
            <span
              key={reaction.emoji}
              className="inline-flex h-6 items-center gap-1 text-xs font-semibold text-[#667085] dark:text-(--muted)"
              title={`${reaction.emoji} · ${reaction.count}`}
            >
              {reaction.image ? (
                <img src={reaction.image} alt={reaction.emoji} className="h-4 max-w-7 object-contain" />
              ) : (
                <span className="text-sm leading-none" aria-hidden="true">
                  {reaction.emoji}
                </span>
              )}
              {reaction.count}
            </span>
          ))}
        </div>
      )}
      {messageItem.embeds?.map((embed, index) => (
        <div
          key={index}
          className="mt-1.5 grid max-w-[min(480px,100%)] gap-1 rounded-lg border-l-4 bg-[#f9fafb] px-3 py-2 text-sm dark:bg-(--raised)"
          style={{ borderLeftColor: embed.color || '#d0d5dd' }}
        >
          {embed.author && <span className="text-xs font-semibold">{embed.author}</span>}
          {embed.title &&
            (embed.url ? (
              <a
                href={embed.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => openExternalLink(event, embed.url)}
                className="font-semibold text-[#175cd3] hover:underline dark:text-(--blue)"
              >
                {embed.title}
              </a>
            ) : (
              <strong>{embed.title}</strong>
            ))}
          {embed.description && (
            <div className="whitespace-pre-wrap text-[#475467] [overflow-wrap:anywhere] dark:text-(--muted)">
              <RichMessageText text={embed.description} />
            </div>
          )}
          {!!embed.fields?.length && (
            <div className="grid gap-1">
              {embed.fields.map((field, position) => (
                <div key={position}>
                  {field.name && <strong className="block text-xs">{field.name}</strong>}
                  <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                    <RichMessageText text={field.value} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
