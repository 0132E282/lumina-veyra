import { Icon } from '@/components/Icon';
import { ChatBubbleQuote, splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { ChatSticker } from '@/features/inbox/ChatSticker';
import {
  ChatHistoryFile,
  ChatHistoryVideo,
  FileTypeBadge,
  isVideoName,
  type ChatAttachment,
} from '@/features/inbox/ConversationAssets';
import { VoiceMessage } from '@/features/inbox/VoiceMessage';

const compact =
  'flex max-w-[360px] min-w-0 items-center gap-2.5 border-0 bg-transparent p-0 text-[13px] text-[#475467] dark:bg-(--surface) dark:text-(--ink)';

type Body = {
  unsupported?: boolean;
  text: string;
  kind?: 'file' | 'image';
  replyTo?: { sender: string; text: string } | null;
};

// Renders what a Zalo message contains; shared by the main chat and the mini chat windows.
export function ZaloMessageBody({
  message,
  attachment,
  onDownload,
  onLoadVideo,
}: {
  message: Body;
  attachment?: ChatAttachment;
  onDownload: () => Promise<void>;
  onLoadVideo: () => Promise<string>;
}) {
  if (attachment?.preview?.startsWith('data:audio/mp4;'))
    return <VoiceMessage src={attachment.preview} onDownload={onDownload} />;
  if (attachment?.filename === 'voice.m4a' || (message.kind === 'file' && message.text === 'voice.m4a'))
    return <VoiceMessage load={onLoadVideo} onDownload={onDownload} />;
  if (message.text === '[Nhãn dán Zalo chưa được hỗ trợ]' && !attachment)
    return <p>Nhãn dán · không có ảnh trong bản lưu</p>;
  if (message.text === '[Nhãn dán]' && (message.kind === 'image' || attachment || message.unsupported))
    return <ChatSticker src={attachment?.preview} loading={attachment?.previewStatus === 'loading'} />;
  if (attachment?.kind === 'file' && isVideoName(attachment.filename))
    return <ChatHistoryVideo item={attachment} load={onLoadVideo} onDownload={onDownload} />;
  if (attachment) return <ChatHistoryFile item={attachment} onDownload={onDownload} />;
  if (message.replyTo)
    return (
      <>
        <ChatBubbleQuote sender={message.replyTo.sender}>{message.replyTo.text}</ChatBubbleQuote>
        <p>{message.text}</p>
      </>
    );
  if (message.text === '[Tệp Zalo chưa được hỗ trợ]')
    return (
      <div className={compact}>
        <FileTypeBadge name="file" compact />
        <span>Tệp đính kèm · không còn trong bản lưu</span>
      </div>
    );
  if (message.kind === 'image')
    return (
      <div className={compact}>
        <span
          className="relative grid h-[34px] w-7 flex-none place-items-center rounded-[6px_12px_6px_6px] border border-[#d6e4ff] bg-[#eff6ff] text-[11px] font-bold text-[#175cd3] after:absolute after:top-0 after:right-0 after:size-3 after:rounded-[0_0_0_6px] after:bg-[#d6e4ff] after:content-['']"
          aria-hidden="true"
        >
          <Icon name="media" size={18} />
        </span>
        <span>Ảnh · không còn trong bản lưu</span>
      </div>
    );
  if (message.kind === 'file' && isVideoName(message.text))
    return (
      <ChatHistoryVideo
        item={{ kind: 'file', filename: message.text, size: null, available: false }}
        load={onLoadVideo}
        onDownload={onDownload}
      />
    );
  if (message.kind === 'file')
    return (
      <div className={compact}>
        <FileTypeBadge name={message.text} compact />
        <span>{message.text} · không còn trong bản lưu</span>
      </div>
    );
  const quoted = splitQuotedText(message.text);
  if (quoted)
    return (
      <>
        <ChatBubbleQuote sender={quoted.sender}>{quoted.quote}</ChatBubbleQuote>
        <p>{quoted.body}</p>
      </>
    );
  return (
    <p>
      {message.kind && <Icon name={message.kind === 'image' ? 'media' : 'paperclip'} size={15} />} {message.text}
    </p>
  );
}
