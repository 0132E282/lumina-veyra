// Pure helpers for the Discord channel (no I/O), unit-tested with node --test.

export function attachmentLabel(attachment) {
  if (attachment.kind === 'image') return '[Ảnh]';
  if (attachment.kind === 'file') return attachment.name ? `[Tệp: ${attachment.name}]` : '[Tệp]';
  return '[Tệp đính kèm]';
}

/** First photo of a message, as the small data URL the page produced (addresses never reach the webview). */
export function messageImage(message) {
  return (
    (message.attachments ?? []).find((attachment) => attachment.kind === 'image' && attachment.image)?.image ||
    undefined
  );
}

/** Every photo of a message, as the small data URLs the page produced. */
export function messageImages(message) {
  return (message.attachments ?? [])
    .filter((attachment) => attachment.kind === 'image' && attachment.image)
    .map((attachment) => attachment.image);
}

/** Names of the files attached to a message (photos are shown as pictures, not listed here). */
export function messageFiles(message) {
  return (message.attachments ?? [])
    .filter((attachment) => attachment.kind === 'file')
    .map((attachment) => attachment.name || 'Tệp đính kèm');
}

/** Text shown in the chat: the message text plus one placeholder per attachment that has no picture of its own. */
export function messageText(message) {
  const labels = (message.attachments ?? [])
    .filter((attachment) => !attachment.image && attachment.kind !== 'file')
    .map(attachmentLabel);
  const text = (message.text ?? '').trim();
  if (text && labels.length) return `${text}\n${labels.join(' ')}`;
  if (!text && !labels.length && (messageImage(message) || messageFiles(message).length)) return '';
  return text || labels.join(' ') || 'Tin nhắn không có nội dung văn bản.';
}

/** Icon kind for a message with no text of its own. */
export function messageKind(message) {
  if ((message.text ?? '').trim()) return undefined;
  const first = (message.attachments ?? []).find((attachment) => attachment.kind !== 'other');
  return first ? first.kind : undefined;
}

/** Row title: a DM shows the person; a server channel shows the channel and its server. */
export function conversationTitle(conversation) {
  if (conversation.kind === 'guild' && conversation.guildName)
    return `${conversation.name} · ${conversation.guildName}`;
  return conversation.name || 'Cuộc trò chuyện Discord';
}

export function conversationPreview(conversation) {
  if (conversation.kind === 'group') return 'Nhóm tin nhắn trực tiếp';
  return conversation.kind === 'guild'
    ? `Kênh trong máy chủ ${conversation.guildName || 'Discord'}`
    : 'Tin nhắn trực tiếp';
}

/** Preview of the newest message already read for a conversation ("Bạn: …" for your own); '' when none was read yet. */
export function lastMessagePreview(messages) {
  const last = messages?.length ? messages[messages.length - 1] : undefined;
  if (!last) return '';
  const text =
    messageText(last).replace(/\s+/g, ' ').trim() ||
    (messageImage(last) ? '[Ảnh]' : messageFiles(last).length ? '[Tệp]' : '');
  return text ? (last.self ? 'Bạn: ' : '') + text.slice(0, 120) : '';
}

export function sortConversations(list) {
  return [...list].sort((left, right) => right.updatedTime - left.updatedTime);
}
export function sortMessages(list) {
  return [...list].sort((left, right) => left.createdTime - right.createdTime);
}
export const threadKey = (accountId, conversationId) => `${accountId}:${conversationId}`;
