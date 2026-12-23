import { loadNotificationSettings } from '@/features/inbox/notification-settings';
// Mini chat windows docked at the bottom right (Messenger style). Channel-neutral: a window only needs a
// key, a title and a thread reference; the host component decides where the messages come from.
import { useSyncExternalStore } from 'react';

export type PopupChat = { key: string; channel: 'zalo' | 'messenger'; name: string; avatar?: string; threadId: string; /** The account of a non-Zalo conversation. */ accountId?: string; group: boolean; minimized: boolean; seenAt: number };
const MAX_CHATS = 6;
const MAX_EXPANDED = 3;
let chats: PopupChat[] = [];
const listeners = new Set<() => void>();
const set = (next: PopupChat[]) => { chats = next; listeners.forEach((fn) => fn()); };

export function openPopupChat(chat: Omit<PopupChat, 'minimized' | 'seenAt'>) {
  const existing = chats.find((item) => item.key === chat.key);
  let next = existing ? chats.map((item) => item.key === chat.key ? { ...item, ...chat, minimized: false } : item) : [...chats, { ...chat, minimized: false, seenAt: Date.now() }];
  const expanded = next.filter((item) => !item.minimized);
  // Keep the screen usable: minimise the oldest expanded windows beyond the limit.
  for (const old of expanded.slice(0, Math.max(0, expanded.length - MAX_EXPANDED))) next = next.map((item) => item.key === old.key ? { ...item, minimized: true, seenAt: Date.now() } : item);
  if (next.length > MAX_CHATS) next = next.filter((item) => !item.minimized || item.key === chat.key).length >= MAX_CHATS ? next.slice(next.length - MAX_CHATS) : next.filter((_chat, index) => index >= next.length - MAX_CHATS || !next[index]!.minimized);
  set(next);
}
// The platform whose inbox the user is looking at right now (null when the inbox is not on screen).
let activeChannel: string | null = null;
export const setInboxActiveChannel = (channel: string | null) => { activeChannel = channel; };

/** A message arrived in a conversation that is not on screen: show it as a bubble at the corner, unless the user is looking at that platform's inbox. */
export function bubbleForIncoming(platform: 'zalo' | 'messenger', chat: Omit<PopupChat, 'minimized' | 'seenAt'>) {
  if (activeChannel === platform || activeChannel === 'all' || !loadNotificationSettings().bubbles) return;
  if (chats.some((item) => item.key === chat.key)) return; // already a window or a bubble
  const next = [...chats, { ...chat, minimized: true, seenAt: Date.now() - 5000 }];
  set(next.length > MAX_CHATS ? next.slice(next.length - MAX_CHATS) : next);
}
export const closePopupChat = (key: string) => set(chats.filter((item) => item.key !== key));
export const togglePopupChat = (key: string) => {
  const target = chats.find((item) => item.key === key);
  if (!target) return;
  if (target.minimized) openPopupChat(target); else set(chats.map((item) => item.key === key ? { ...item, minimized: true, seenAt: Date.now() } : item));
};
export const markPopupSeen = (key: string) => set(chats.map((item) => item.key === key ? { ...item, seenAt: Date.now() } : item));
export function usePopupChats() { return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => chats); }
