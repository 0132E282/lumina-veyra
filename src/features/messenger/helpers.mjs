// Pure helpers for the Messenger fanpage channel (no I/O so they can be unit tested).
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

export function sortConversations(list) {
  return [...list].sort((a, b) => (Number(b.updatedTime) || 0) - (Number(a.updatedTime) || 0));
}

// Oldest first, de-duplicated by id (later entries win), stable for equal timestamps.
export function mergeMessages(previous, incoming) {
  const byId = new Map();
  for (const message of previous) byId.set(message.id, message);
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].map((message, index) => ({ message, index })).sort((a, b) => (Number(a.message.createdTime) || 0) - (Number(b.message.createdTime) || 0) || a.index - b.index).map((item) => item.message);
}

// Meta only allows replies within 24h of the customer's last message. Unknown (no customer message loaded) is not "expired": the backend decides.
export function replyWindow(messages, now) {
  let last = 0;
  for (const message of messages) if (!message.self && Number(message.createdTime) > last) last = Number(message.createdTime);
  if (!last) return { known: false, open: true, lastCustomerAt: 0 };
  return { known: true, open: now - last <= REPLY_WINDOW_MS, lastCustomerAt: last };
}

// Errors that mean the page token no longer works: polling must stop instead of hammering Meta.
export function isInvalidTokenError(text) {
  return typeof text === 'string' && /(token page|token không thuộc|chưa kết nối page|thiếu quyền)/i.test(text);
}

export function attachmentLabel(attachment) {
  if (attachment.kind === 'image') return '[Ảnh]';
  return attachment.name ? `[Tệp: ${attachment.name}]` : '[Tệp]';
}

// Attachment URLs never reach the webview, so attachments become typed placeholders after the text.
export function messageBody(message) {
  const labels = (message.attachments ?? []).map(attachmentLabel);
  return [message.text, ...labels].filter((part) => part && String(part).trim()).join('\n');
}

export function messageKind(message) {
  if (message.text && message.text.trim()) return undefined;
  const first = (message.attachments ?? [])[0];
  return first ? (first.kind === 'image' ? 'image' : 'file') : undefined;
}

export function previewText(snippet, unreadCount) {
  return snippet && snippet.trim() ? snippet : unreadCount ? 'Tin nhắn mới' : 'Chưa có nội dung';
}

export const threadKey = (accountId, conversationId) => `messenger:${accountId}|${conversationId}`;
