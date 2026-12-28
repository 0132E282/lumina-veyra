import type { PersonalMessage } from './personalApi.ts';

export const HISTORY_LIMIT = 200;
const MAX_CACHED_THREADS = 30;

const keyOf = (message: Pick<PersonalMessage, 'sender' | 'text' | 'at'>) =>
  `${message.sender}\u0000${message.text}\u0000${message.at}`;

/**
 * Merge the history saved on disk with the messages read live from the page: a saved message already present in the live list
 * (same sender, text and time) is dropped, the rest is ordered old to new and cut to the newest `limit`.
 * Copies are counted, so two genuinely identical live messages stay two rows.
 */
export function mergeHistory(
  saved: readonly PersonalMessage[],
  live: readonly PersonalMessage[],
  limit = HISTORY_LIMIT,
): PersonalMessage[] {
  const covered = new Map<string, number>();
  for (const message of live) covered.set(keyOf(message), (covered.get(keyOf(message)) ?? 0) + 1);
  const rows = [...live];
  for (const message of saved) {
    const key = keyOf(message),
      left = covered.get(key) ?? 0;
    if (left > 0) covered.set(key, left - 1);
    else rows.push(message);
  }
  const ordered = rows
    .map((message, index) => ({ message, index }))
    .sort((a, b) => a.message.at - b.message.at || a.index - b.index)
    .map((item) => item.message);
  return ordered.length > limit ? ordered.slice(ordered.length - limit) : ordered;
}

/** Cache key: a thread id only means something inside one account slot. */
export const historyKey = (slot: string, threadId: string) => `${slot}|${threadId}`;

/** Keeps the cache small: the most recently written keys win. */
export function trimCache<Value>(cache: Record<string, Value>, keep = MAX_CACHED_THREADS): Record<string, Value> {
  const keys = Object.keys(cache);
  if (keys.length <= keep) return cache;
  return Object.fromEntries(keys.slice(keys.length - keep).map((key) => [key, cache[key]!]));
}
