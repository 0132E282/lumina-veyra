// Pure helpers for the LinkedIn channel (no I/O), unit-tested with node --test.

/** True when the native layer reports the LinkedIn browser session is no longer valid (cookies expired or revoked). */
export function isSessionExpiredError(text) {
  return (
    typeof text === 'string' &&
    /hết hạn|hết hiệu lực|đăng nhập lại|không còn hiệu lực|phiên|cookie|li_at|401|403/i.test(text)
  );
}

export function attachmentLabel(attachment) {
  if (attachment.kind === 'image') return '[Ảnh]';
  if (attachment.kind === 'file') return attachment.name ? `[Tệp: ${attachment.name}]` : '[Tệp]';
  return '[Tệp đính kèm]';
}

/** Text shown in the chat: the message text plus one placeholder per attachment (URLs never reach the webview). */
export function messageText(message) {
  const labels = (message.attachments ?? []).map(attachmentLabel);
  const text = (message.text ?? '').trim();
  if (text && labels.length) return `${text}\n${labels.join(' ')}`;
  return text || labels.join(' ') || 'Tin nhắn không có nội dung văn bản';
}

/** Icon kind for a message with no text of its own. */
export function messageKind(message) {
  if ((message.text ?? '').trim()) return undefined;
  const first = (message.attachments ?? []).find((attachment) => attachment.kind !== 'other');
  return first ? first.kind : undefined;
}

export function sortConversations(list) {
  return [...list].sort((left, right) => right.updatedTime - left.updatedTime);
}

export function sortMessages(list) {
  return [...list].sort((left, right) => left.createdTime - right.createdTime);
}

export const threadKey = (accountId, conversationId) => `${accountId}:${conversationId}`;
