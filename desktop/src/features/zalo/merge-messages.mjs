import { byTimestamp } from './message-order.mjs';
import { isZaloSystemPlaceholder } from './system-placeholder.mjs';
function mergeMetadata(old, message) {
  const merged =
    old?.kind && !message.kind && message.unsupported === true
      ? { ...message, kind: old.kind, text: old.text }
      : message;
  const identified = old?.senderId && !merged.senderId ? { ...merged, senderId: old.senderId } : merged;
  const withQuote = old?.quotable && !identified.quotable ? { ...identified, quotable: true } : identified;
  const withReply = old?.replyTo && !withQuote.replyTo ? { ...withQuote, replyTo: old.replyTo } : withQuote;
  // Missing metadata in cached snapshots must not erase verified live mentions.
  const withMentions =
    old?.mentions && !Object.hasOwn(withReply, 'mentions') && old.text === withReply.text
      ? { ...withReply, mentions: old.mentions }
      : withReply;
  return withMentions;
}

// Identity is scoped by thread kind and id; never infer duplicates from text alone.
export function mergeMessages(previous, incoming, priorityThread = '', limit = 1000) {
  const items = new Map();
  for (const message of [...previous, ...incoming]) {
    if (
      !message ||
      typeof message.id !== 'string' ||
      !message.id ||
      typeof message.threadId !== 'string' ||
      !message.threadId ||
      typeof message.group !== 'boolean' ||
      typeof message.text !== 'string' ||
      isZaloSystemPlaceholder(message.text)
    )
      continue;
    const key = `${message.group ? 'g' : 'u'}:${message.threadId}:${message.id}`;
    const old = items.get(key);
    items.set(key, mergeMetadata(old, message));
  }
  const ordered = Array.from(items.values()).sort(byTimestamp);
  return retainThreadHistory(ordered, priorityThread, limit);
}

function retainThreadHistory(ordered, priorityThread, limit) {
  if (ordered.length <= limit) return ordered;
  const isPriority = (message) => `${message.group ? 'group' : 'user'}:${message.threadId}` === priorityThread;
  const priority = ordered.filter(isPriority).slice(-Math.min(50, limit));
  const remaining = Math.max(0, limit - priority.length);
  const reserved = new Set(priority);
  const others = remaining ? ordered.filter((message) => !reserved.has(message)).slice(-remaining) : [];
  return [...others, ...priority].sort(byTimestamp);
}
