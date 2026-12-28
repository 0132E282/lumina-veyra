import type { ChatMessageBase } from '@/features/inbox/ChatBubble';
import { splitQuotedText } from '@/features/inbox/ChatBubbleQuote';
import { useState, type RefObject } from 'react';

type Quote = { sender: string; text: string };
export function quotedText(draft: string, reply?: Quote | null) {
  if (!reply) return draft;
  // Zalo không hiểu Markdown: một dòng "↪ Người gửi: nội dung" gọn hơn các dòng "> " khi hiện bên phía người nhận.
  return `↪ ${reply.sender.replace(/\s+/g, ' ')}: ${reply.text.replace(/\s+/g, ' ').slice(0, 200)}\n${draft}`;
}

export function useChatReply(
  key: string,
  input: RefObject<HTMLTextAreaElement | null>,
  draft: string,
  messages?: readonly ChatMessageBase[],
) {
  const [selected, setSelected] = useState<(Quote & { key: string; id: string; nativeId?: string }) | null>(null);
  const reply =
    selected?.key === key && (!messages || messages.some((chatMessageBase) => chatMessageBase.id === selected.id))
      ? selected
      : null;
  const text = quotedText(draft, reply?.nativeId ? null : reply);
  function start(chatMessageBase: ChatMessageBase, file?: { kind: string; filename: string }) {
    const kind = file?.kind ?? chatMessageBase.kind;
    const voice = kind === 'file' && (file?.filename || chatMessageBase.text) === 'voice.m4a';
    const label = voice ? '[Thoại]' : kind === 'image' ? '[Ảnh]' : '[Tệp]';
    setSelected({
      key,
      id: chatMessageBase.id,
      sender: chatMessageBase.self ? 'Bạn' : chatMessageBase.sender || 'Người gửi',
      text: voice
        ? '[Thoại] Tin nhắn thoại'
        : kind
          ? `${label} ${file?.filename || chatMessageBase.text}`.trim()
          : splitQuotedText(chatMessageBase.text)?.body.trim() || chatMessageBase.text,
      nativeId: chatMessageBase.quotable ? chatMessageBase.id : undefined,
    });
    input.current?.focus();
  }
  const nativeQuote = reply?.nativeId ? { sender: reply.sender, text: reply.text } : undefined;
  return { reply, text, start, nativeQuote, cancel: () => setSelected((old) => (old === selected ? null : old)) };
}
