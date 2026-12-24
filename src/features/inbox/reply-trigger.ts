import { toMs } from './chat-time.ts';

export type ReplyMessage = {
  senderId?: string;
  sender?: string;
  id: string;
  self: boolean;
  text: string;
  timestamp: string;
  kind?: string;
  unsupported?: boolean;
};

export function incomingText(message?: ReplyMessage) {
  return message && !message.self && !message.kind && !message.unsupported && message.text.trim() ? message : undefined;
}

// Only an append to an already displayed conversation qualifies. Ignore initial
// history, refreshing metadata, prepending older pages and replacing a thread.
export function hasNewIncoming(previous: ReplyMessage | undefined, messages: ReplyMessage[], now: number) {
  const last = incomingText(messages.at(-1));
  if (!previous || !last || previous.id === last.id) return false;
  const age = now - toMs(last.timestamp);
  if (age < -5000 || age > 90000) return false;
  return messages
    .slice(-12, -1)
    .some(
      (replyMessage) =>
        replyMessage.id === previous.id && replyMessage.self === previous.self && replyMessage.text === previous.text,
    );
}
