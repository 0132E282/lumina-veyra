import { renderMentions, type MentionRange } from '@/features/inbox/MentionText';
import type { Profile } from '@/features/inbox/ProfileAvatar';
import { ZaloLinkText } from '@/features/zalo/ZaloLinkText';
import { Icon } from '@/components/Icon';
import { ChatBubbleQuote, splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { ChatSticker } from '@/features/inbox/ChatSticker';
import {
  ChatHistoryFile,
  ChatHistoryVideo,
  FileTypeBadge,
  formatAttachmentSize,
  isVideoName,
  type ChatAttachment,
} from '@/features/inbox/ConversationAssets';
import { parseCall } from '@/features/inbox/call-text';
import { captionParts, meaningfulCaption } from '@/features/inbox/zalo-caption';
import { TextFileCard } from '@/features/inbox/TextFileCard';
import { MAX_TEXT_PREVIEW_BYTES } from '@/features/inbox/txt-preview';
import { VoiceMessage } from '@/features/inbox/VoiceMessage';

const compact =
  'flex max-w-[360px] min-w-0 items-center gap-2.5 border-0 bg-transparent p-0 text-[13px] text-[#475467] dark:bg-(--surface) dark:text-(--ink)';

type Body = {
  threadId: string;
  group: boolean;
  id: string;
  unsupported?: boolean;
  mentions?: MentionRange[];
  text: string;
  kind?: 'file' | 'image';
  replyTo?: { sender: string; text: string } | null;
};

function CallCard({
  title,
  detail,
  missed,
  video,
}: {
  title: string;
  detail: string;
  missed: boolean;
  video: boolean;
  direction: 'in' | 'out' | null;
}) {
  return (
    <div className="flex max-w-[240px] items-center gap-2">
      <span
        className={`grid size-7 flex-none place-items-center rounded-full ${
          missed
            ? 'bg-[#d92d20]/12 text-[#d92d20] dark:bg-[#ff8787]/15 dark:text-[#ff8787]'
            : 'bg-[#16a34a]/12 text-[#16a34a] dark:bg-[#4ade80]/15 dark:text-[#4ade80]'
        }`}
        aria-hidden="true"
      >
        {missed && !video ? (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path
              d="M3 14c5-4 13-4 18 0l-2 3-4-1v-3c-2-.7-4-.7-6 0v3l-4 1-2-3Z"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <Icon name={video ? 'camera' : 'phone'} size={15} />
        )}
      </span>
      <span className="grid min-w-0">
        <strong
          className={`truncate text-[13.5px] leading-[1.25] font-semibold ${missed ? 'text-[#d92d20] dark:text-[#ff8787]' : ''}`}
        >
          {title}
        </strong>
        {detail && <span className="truncate text-[12px] leading-[1.25] opacity-70">{detail}</span>}
      </span>
    </div>
  );
}

// Renders what a Zalo message contains; shared by the main chat and the mini chat windows.
type ZaloBodyProps = {
  account?: string | null;
  message: Body;
  profiles?: ReadonlyMap<string, Profile>;
  attachment?: ChatAttachment | null;
  onDownload: () => Promise<void>;
  onLoadVideo: () => Promise<string>;
  onLoadText?: () => Promise<string>;
  onTextDownload?: () => Promise<void>;
};

export function ZaloMessageBody(props: ZaloBodyProps) {
  const { message, attachment, onLoadVideo, onDownload } = props;
  const media = voiceOrSticker(message, attachment, onLoadVideo, onDownload);
  if (media) return media;
  if (attachment?.kind === 'file' && isVideoName(attachment.filename))
    return <ChatHistoryVideo item={attachment} load={onLoadVideo} onDownload={onDownload} />;
  if (attachment) return <ZaloAttachmentBody {...props} attachment={attachment} />;
  return <ZaloTextBody {...props} />;
}

function voiceOrSticker(
  message: Body,
  attachment: ZaloBodyProps['attachment'],
  onLoadVideo: ZaloBodyProps['onLoadVideo'],
  onDownload: ZaloBodyProps['onDownload'],
) {
  if (attachment?.preview?.startsWith('data:audio/mp4;'))
    return <VoiceMessage src={attachment.preview} onDownload={onDownload} />;
  if (attachment?.filename === 'voice.m4a' || (message.kind === 'file' && message.text === 'voice.m4a'))
    return <VoiceMessage load={onLoadVideo} onDownload={onDownload} />;
  if (message.text === '[Nhãn dán Zalo chưa được hỗ trợ]' && !attachment)
    return <p>Nhãn dán · không có ảnh trong bản lưu</p>;
  if (message.text === '[Nhãn dán]' && (message.kind === 'image' || attachment || message.unsupported))
    return <ChatSticker src={attachment?.preview} loading={attachment?.previewStatus === 'loading'} />;
  return null;
}

function ZaloAttachmentBody({
  message,
  account,
  profiles,
  attachment,
  onLoadText,
  onTextDownload,
  onDownload,
}: ZaloBodyProps & { attachment: ChatAttachment }) {
  const caption = meaningfulCaption(message.text, attachment.filename);
  const size = formatAttachmentSize(attachment.size);
  const file =
    attachment.kind === 'file' && /\.txt$/i.test(attachment.filename) ? (
      <TextFileCard
        key={JSON.stringify([
          account,
          message.threadId,
          message.group,
          message.id,
          attachment.filename,
          attachment.size,
          !!attachment.textPreview,
        ])}
        name={attachment.filename}
        size={size}
        initialPreview={attachment.textPreview}
        {...(attachment.available &&
          (attachment.size == null || attachment.size <= MAX_TEXT_PREVIEW_BYTES) && { onLoad: onLoadText })}
        {...(attachment.available && { onDownload: onTextDownload })}
        {...(attachment.size != null &&
          attachment.size > MAX_TEXT_PREVIEW_BYTES && { unavailableReason: 'Tệp vượt giới hạn xem trước 1 MB.' })}
      />
    ) : (
      <ChatHistoryFile item={attachment} onDownload={onDownload} />
    );
  if (!caption) return file;
  return (
    <>
      {file}
      <p className="mt-1.5 break-words whitespace-pre-wrap group-data-[captioned]/row:mt-0 group-data-[captioned]/row:w-0 group-data-[captioned]/row:min-w-full group-data-[captioned]/row:px-3 group-data-[captioned]/row:pt-2">
        {account && caption === message.text && message.mentions?.length
          ? renderMentions(
              caption,
              0,
              message.mentions,
              profiles,
              JSON.stringify([account, message.threadId, message.group]),
            )
          : captionParts(caption).map((part, index) =>
              part.mention ? (
                <span key={index} className="font-medium text-[#175cd3] dark:text-[#9cc3ff]">
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
      </p>
    </>
  );
}

function ZaloTextBody({ message, account, profiles, onLoadVideo, onDownload }: ZaloBodyProps) {
  const call = parseCall(message.text);
  if (call) return <CallCard {...call} />;
  if (message.replyTo)
    return (
      <>
        <ChatBubbleQuote sender={message.replyTo.sender}>{message.replyTo.text}</ChatBubbleQuote>
        <ZaloLinkText
          account={account}
          message={message}
          text={message.text}
          mentions={message.mentions}
          profiles={profiles}
        />
      </>
    );
  const missing = missingAttachment(message, onLoadVideo, onDownload);
  if (missing) return missing;
  const quoted = splitQuotedText(message.text);
  if (quoted)
    return (
      <>
        <ChatBubbleQuote sender={quoted.sender}>{quoted.quote}</ChatBubbleQuote>
        <ZaloLinkText account={account} message={message} text={quoted.body} />
      </>
    );
  return (
    <ZaloLinkText
      account={account}
      message={message}
      text={message.text}
      mentions={message.mentions}
      profiles={profiles}
    />
  );
}

function missingAttachment(
  message: Body,
  onLoadVideo: ZaloBodyProps['onLoadVideo'],
  onDownload: ZaloBodyProps['onDownload'],
) {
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
          <Icon name="media" size={15} />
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
  return null;
}
