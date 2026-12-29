import type { PersonalChat, PersonalThread } from '@/features/messenger/personalApi';

export type LastMessage = { source: string; preview: string; timestamp: number };

// Keep a cross-device preview only until its actual message reaches the pane.
// The list may collapse whitespace and truncate long messages.
export function pendingSelfUpdate(thread: PersonalThread, chat: PersonalChat | null) {
  const update = thread.selfUpdate;
  if (!update) return null;
  if (chat?.thread.id !== thread.id) return update;
  const last = chat.messages.at(-1);
  if (!last) return update;
  if (last.at > update.at) return null;
  const text = update.text.replace(/(?:…|\.\.\.)$/, '').trim();
  const match = last.self && (last.text.replace(/\s+/g, ' ').startsWith(text) || last.image || last.hasImage);
  return match && update.at - last.at < 120000 ? null : update;
}

export function personalPreview(
  thread: PersonalThread,
  chat: PersonalChat | null,
  previous?: LastMessage,
): LastMessage | null {
  const update = pendingSelfUpdate(thread, chat);
  if (update) return { source: thread.preview, preview: thread.preview, timestamp: update.at };
  const cached = previous?.source === thread.preview ? previous : null;
  if (chat?.thread.id !== thread.id || chat.thread.preview !== thread.preview || chat.pending) return cached;
  const last = chat.messages.at(-1);
  if (!last || !last.at) return cached;
  return lastMessagePreview(thread.preview, last) ?? cached;
}

function lastMessagePreview(source: string, last: PersonalChat['messages'][number]): LastMessage | null {
  const body = last.image || last.hasImage ? '[Ảnh]' : last.text.trim().replace(/\s+/g, ' ');
  if (!body) return null;
  return { source, preview: (last.self ? 'Bạn: ' : '') + body.slice(0, 160), timestamp: last.at };
}
