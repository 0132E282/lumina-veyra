import { ChatSticker } from '@/features/inbox/ChatSticker';
import { Icon } from '@/components/Icon';
import { ChatBubbleQuote, splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { ChatHistoryFile, ChatHistoryVideo, FileTypeBadge, isVideoName, type ChatAttachment } from '@/features/inbox/ConversationAssets';

type Body = { unsupported?: boolean; text: string; kind?: 'file' | 'image'; replyTo?: { sender: string; text: string } | null };

// Renders what a Zalo message contains; shared by the main chat and the mini chat windows.
export function ZaloMessageBody({ message, attachment, onDownload, onLoadVideo }: { message: Body; attachment?: ChatAttachment; onDownload: () => Promise<void>; onLoadVideo: () => Promise<string> }) {
  if (attachment?.preview?.startsWith('data:audio/mp4;')) return <audio controls preload="metadata" aria-label="Tin nhắn thoại" src={attachment.preview} />;
  if (message.text === '[Nhãn dán Zalo chưa được hỗ trợ]' && !attachment) return <p>Nhãn dán · không có ảnh trong bản lưu</p>;
  if (message.text === '[Nhãn dán]' && (message.kind === 'image' || attachment || message.unsupported))
    return <ChatSticker src={attachment?.preview} loading={attachment?.previewStatus === 'loading'} />;
  if (attachment?.kind === 'file' && isVideoName(attachment.filename)) return <ChatHistoryVideo item={attachment} load={onLoadVideo} onDownload={onDownload} />;
  if (attachment) return <ChatHistoryFile item={attachment} onDownload={onDownload} />;
  if (message.replyTo) return <><ChatBubbleQuote sender={message.replyTo.sender}>{message.replyTo.text}</ChatBubbleQuote><p>{message.text}</p></>;
  if (message.text === '[Tệp Zalo chưa được hỗ trợ]') return <div className="chat-history-file chat-history-file-compact"><FileTypeBadge name="file" /><span>Tệp đính kèm · không còn trong bản lưu</span></div>;
  if (message.kind === 'image') return <div className="chat-history-file chat-history-file-compact"><span className="file-type-badge file-type-badge-generic" aria-hidden="true"><Icon name="media" size={18} /></span><span>Ảnh · không còn trong bản lưu</span></div>;
  if (message.kind === 'file' && isVideoName(message.text)) return <ChatHistoryVideo item={{ kind: 'file', filename: message.text, size: null, available: false }} load={onLoadVideo} onDownload={onDownload} />;
  if (message.kind === 'file') return <div className="chat-history-file chat-history-file-compact"><FileTypeBadge name={message.text} /><span>{message.text} · không còn trong bản lưu</span></div>;
  const quoted = splitQuotedText(message.text);
  if (quoted) return <><ChatBubbleQuote sender={quoted.sender}>{quoted.quote}</ChatBubbleQuote><p>{quoted.body}</p></>;
  return <p>{message.kind && <Icon name={message.kind === 'image' ? 'media' : 'paperclip'} size={15} />} {message.text}</p>;
}
