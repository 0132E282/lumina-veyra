import { toMs } from './chat-time.ts';
import { mentionsAccount } from './unread-count.ts';

export type ReplyMessage = {
  senderId?: string;
  sender?: string;
  id: string;
  self: boolean;
  text: string;
  timestamp: string;
  kind?: string;
  unsupported?: boolean;
  /** The message this one answers, when it is one. */
  reply?: { sender?: string; targetId?: string };
};

export function incomingText(message?: ReplyMessage) {
  if (message && !message.self && !message.kind && !message.unsupported && message.text.trim()) return message;
  return null;
}

// Only an append to an already displayed conversation qualifies. Ignore initial
// history, refreshing metadata, prepending older pages and replacing a thread.
export function hasNewIncoming(previous: ReplyMessage | null = null, messages: ReplyMessage[], now: number) {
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

/**
 * In a group the AI only answers a message aimed at the account: it tags the account's name, or answers
 * one of the account's own messages. Anything else in the group is left alone.
 */
export function addressesAccount(message: ReplyMessage | null = null, messages: ReplyMessage[], name?: string | null) {
  if (!message) return false;
  if (mentionsAccount(message.text, name)) return true;
  const target = message.reply?.targetId;
  return !!target && messages.some((item) => item.self && item.id === target);
}
