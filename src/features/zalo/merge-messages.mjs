// Identity is scoped by thread kind and id; never infer duplicates from text alone.
export function mergeMessages(previous, incoming, priorityThread = '', limit = 1000) {
  const items = new Map();
  for (const message of [...previous, ...incoming]) {
    if (!message || typeof message.id !== 'string' || !message.id || typeof message.threadId !== 'string' || !message.threadId || typeof message.group !== 'boolean' || typeof message.text !== 'string') continue;
    const key = `${message.group ? 'g' : 'u'}:${message.threadId}:${message.id}`;
    const old = items.get(key);
    const merged = old?.kind && !message.kind && message.unsupported === true ? { ...message, kind: old.kind, text: old.text } : message;
    const identified = old?.senderId && !merged.senderId ? { ...merged, senderId: old.senderId } : merged;
    const withQuote = old?.quotable && !identified.quotable ? { ...identified, quotable: true } : identified;
    items.set(key, old?.replyTo && !withQuote.replyTo ? { ...withQuote, replyTo: old.replyTo } : withQuote);
  }
  const ordered = Array.from(items.values()).sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
  const isPriority = (m) => `${m.group ? 'group' : 'user'}:${m.threadId}` === priorityThread;
  const priority = ordered.filter(isPriority).slice(-Math.min(50, limit));
  const remaining = Math.max(0, limit - priority.length);
  const others = remaining ? ordered.filter((m) => !isPriority(m)).slice(-remaining) : [];
  return [...others, ...priority].sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
}
