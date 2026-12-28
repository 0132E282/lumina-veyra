import type { ThreadPref } from './channel.ts';

const ZALO_ID = /^[^|]+\|(user|group):/;

/**
 * Does `text` tag the account? Zalo writes a tag as "@<name>"; Messenger only shows the plain name in its list preview (`plainName`).
 * An unknown or very short account name cannot be told apart, so it is never a tag.
 */
export function mentionsAccount(text: string | undefined, name: string | null | undefined, plainName = false): boolean {
  const own = name?.trim().toLowerCase();
  if (!text || !own || own.length < 2) return false;
  return text.toLowerCase().includes(plainName ? own : '@' + own);
}

/** Badge rule: a one-to-one conversation always counts; a group only when somebody tagged the user. */
export const countsTowardBadge = (thread: { group?: boolean; mentioned?: boolean }) =>
  !thread.group || !!thread.mentioned;

/**
 * Per-account count of Zalo conversations marked unread in Lumina.
 * For accounts whose conversation list is known (`listed` maps owner to visible pref ids), an unread flag only counts
 * when its conversation is still listed: ids of hidden or vanished conversations must not keep a badge forever.
 * Accounts without a known list are counted as stored.
 * A group conversation counts only when its id is in `mentioned` (somebody tagged the user); one-to-one chats always count.
 */
export function countZaloUnread(
  prefs: Record<string, ThreadPref>,
  listed: ReadonlyMap<string, ReadonlySet<string>>,
  mentioned: ReadonlySet<string> = new Set(),
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, pref] of Object.entries(prefs)) {
    if (!pref.unread || !ZALO_ID.test(id)) continue;
    const owner = id.split('|', 1)[0]!;
    const known = listed.get(owner);
    if (known && !known.has(id)) continue;
    if (id.includes('|group:') && !mentioned.has(id)) continue;
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return counts;
}

/** Live message arrival: should it flag the conversation unread? */
export function shouldFlagUnread(
  pref: ThreadPref | undefined,
  timestamp: number,
  isActive: boolean,
  windowFocused: boolean,
): boolean {
  if (pref?.unread) return false;
  if (timestamp && timestamp <= (pref?.readAt ?? 0)) return false;
  return !(isActive && windowFocused);
}
