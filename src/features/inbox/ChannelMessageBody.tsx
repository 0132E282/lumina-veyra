import { ChatSticker } from '@/features/inbox/ChatSticker';
import { ChatBubbleQuote, splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { Icon } from '@/components/Icon';
import { sanitizeEmailHtml } from '@/shared/safe-content';
import type { ChannelMessage } from '@/features/inbox/channel';
import { ClickableImage } from '@/features/inbox/ClickableImage';

// Body of one message of a ChannelController conversation: sanitized email HTML, or a photo and/or text.
export function ChannelMessageBody({ message: m }: { message: ChannelMessage }) {
  if (m.html) return <div className="channel-email-body" dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(m.html).html }} />;
  if (m.sticker) return <ChatSticker src={m.image} />;
  const quote = splitQuotedText(m.text);
  return <>
    {quote && <ChatBubbleQuote sender={quote.sender}>{quote.quote}</ChatBubbleQuote>}
    {m.image && <ClickableImage className={m.text.trim() ? "channel-message-image" : "chat-history-file-preview"} src={m.image} alt="Ảnh đính kèm" />}
    {(m.text || !m.image) && <p>{m.kind && !m.image && <Icon name={m.kind === 'image' ? 'media' : 'paperclip'} size={15} />} {quote?.body ?? m.text}</p>}
  </>;
}
