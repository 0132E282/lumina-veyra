import { useState, type RefObject } from 'react';
import type { ChatMessageBase } from '@/features/inbox/ChatBubble';

type Quote = { sender: string; text: string };
export function quotedText(draft: string, reply?: Quote | null) {
  if (!reply) return draft;
  return `> ${reply.sender.replace(/\s+/g, ' ')}\n> ${reply.text.replace(/\s+/g, ' ').slice(0, 400)}\n\n${draft}`;
}

export function useChatReply(key: string, input: RefObject<HTMLTextAreaElement | null>, draft: string, messages?: readonly ChatMessageBase[]) {
  const [selected, setSelected] = useState<(Quote & { key: string; id: string; nativeId?: string }) | null>(null);
  const reply = selected?.key === key && (!messages || messages.some(m => m.id === selected.id)) ? selected : null;
  const text = quotedText(draft, reply?.nativeId ? null : reply);
  function start(m: ChatMessageBase, file?: { kind: string; filename: string }) {
    const kind = file?.kind ?? m.kind;
    const label = kind === 'image' ? '[Ảnh]' : '[Tệp]';
    setSelected({ key, id: m.id, sender: m.self ? 'Bạn' : m.sender || 'Người gửi',
      text: kind ? `${label} ${file?.filename || m.text}`.trim() : m.text, nativeId: m.quotable ? m.id : undefined });
    input.current?.focus();
  }
  const nativeQuote = reply?.nativeId ? { sender: reply.sender, text: reply.text } : undefined;
  return { reply, text, start, nativeQuote, cancel: () => setSelected(old => old === selected ? null : old) };
}
