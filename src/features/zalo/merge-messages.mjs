import { byTimestamp } from './message-order.mjs';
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
      typeof message.text !== 'string'
    )
      continue;
    const key = `${message.group ? 'g' : 'u'}:${message.threadId}:${message.id}`;
    const old = items.get(key);
    const merged =
      old?.kind && !message.kind && message.unsupported === true
        ? { ...message, kind: old.kind, text: old.text }
        : message;
    const identified = old?.senderId && !merged.senderId ? { ...merged, senderId: old.senderId } : merged;
    const withQuote = old?.quotable && !identified.quotable ? { ...identified, quotable: true } : identified;
    items.set(key, old?.replyTo && !withQuote.replyTo ? { ...withQuote, replyTo: old.replyTo } : withQuote);
  }
  const ordered = Array.from(items.values()).sort(byTimestamp);
  const isPriority = (message) => `${message.group ? 'group' : 'user'}:${message.threadId}` === priorityThread;
  const priority = ordered.filter(isPriority).slice(-Math.min(50, limit));
  const remaining = Math.max(0, limit - priority.length);
  const others = remaining ? ordered.filter((message) => !isPriority(message)).slice(-remaining) : [];
  return [...others, ...priority].sort(byTimestamp);
}
