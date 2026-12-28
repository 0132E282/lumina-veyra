import { loadNotificationSettings } from '@/features/inbox/notification-settings';
import { shouldShowPopup } from '@/features/inbox/popup-visibility';
import { createStore } from '@/store/createStore';
// Mini chat windows docked at the bottom right (Messenger style). Channel-neutral: a window only needs a
// key, a title and a thread reference; the host component decides where the messages come from.

export type PopupChat = {
  key: string;
  channel: 'zalo' | 'messenger';
  name: string;
  avatar?: string;
  threadId: string;
  /** Account owning this conversation; legacy entries without one are unavailable. */ accountId?: string;
  group: boolean;
  minimized: boolean;
  seenAt: number;
};
const MAX_CHATS = 6;
const MAX_EXPANDED = 3;
const WINDOW_WIDTH = 400;
const WINDOW_GAP = 12;
const BUBBLE_COLUMN = 48 + WINDOW_GAP;
// How many windows fit side by side: narrow screens (<= 900px) get one so the main chat stays visible.
const maxExpanded = () => {
  if (typeof window === 'undefined') return MAX_EXPANDED;
  if (window.innerWidth <= 900) return 1;
  const fit = Math.floor((window.innerWidth - 32 - BUBBLE_COLUMN) / (WINDOW_WIDTH + WINDOW_GAP));
  return Math.max(1, Math.min(MAX_EXPANDED, fit));
};
const chatStore = createStore<PopupChat[]>('popupChats', []);
const set = (next: PopupChat[]) => chatStore.set(next);

// Key of the conversation open in the main chat area (same format as `PopupChat.key`), or null.
let mainOpenKey: string | null = null;
const appFocused = () => typeof document === 'undefined' || document.hasFocus();
const openedInMain = (key: string) => mainOpenKey === key;
export function openPopupChat(chat: Omit<PopupChat, 'minimized' | 'seenAt'>) {
  if (!shouldShowPopup({ openedInMain: openedInMain(chat.key), appFocused: appFocused() })) return;
  const existing = chatStore.get().find((item) => item.key === chat.key);
  let next = existing
    ? chatStore.get().map((item) => (item.key === chat.key ? { ...item, ...chat, minimized: false } : item))
    : [...chatStore.get(), { ...chat, minimized: false, seenAt: Date.now() }];
  const expanded = next.filter((item) => !item.minimized);
  // Keep the screen usable: minimise the oldest expanded windows beyond the limit.
  for (const old of expanded.slice(0, Math.max(0, expanded.length - maxExpanded())))
    next = next.map((item) => (item.key === old.key ? { ...item, minimized: true, seenAt: Date.now() } : item));
  if (next.length > MAX_CHATS)
    next =
      next.filter((item) => !item.minimized || item.key === chat.key).length >= MAX_CHATS
        ? next.slice(next.length - MAX_CHATS)
        : next.filter((_chat, index) => index >= next.length - MAX_CHATS || !next[index]!.minimized);
  set(next);
}
// The platform whose inbox the user is looking at right now (null when the inbox is not on screen).
let activeChannel: string | null = null;
export const setInboxActiveChannel = (channel: string | null) => {
  activeChannel = channel;
};

/** A message arrived in a conversation that is not on screen: show it as a bubble at the corner, unless the user is looking at that platform's inbox. */
export function bubbleForIncoming(platform: 'zalo' | 'messenger', chat: Omit<PopupChat, 'minimized' | 'seenAt'>) {
  if (activeChannel === platform || activeChannel === 'all' || !loadNotificationSettings().bubbles) return;
  if (!shouldShowPopup({ openedInMain: openedInMain(chat.key), appFocused: appFocused() })) return;
  if (chatStore.get().some((item) => item.key === chat.key)) return; // already a window or a bubble
  const next = [...chatStore.get(), { ...chat, minimized: true, seenAt: Date.now() - 5000 }];
  set(next.length > MAX_CHATS ? next.slice(next.length - MAX_CHATS) : next);
}
export const closePopupChat = (key: string) => {
  if (chatStore.get().some((item) => item.key === key)) set(chatStore.get().filter((item) => item.key !== key));
};
/** The main chat area now shows this conversation (null when none): its mini window / bubble is closed. */
export function setMainOpenChat(key: string | null) {
  mainOpenKey = key;
  if (key && appFocused()) closePopupChat(key);
}
if (typeof window !== 'undefined')
  window.addEventListener('focus', () => {
    if (mainOpenKey) closePopupChat(mainOpenKey);
  });
export const togglePopupChat = (key: string) => {
  const target = chatStore.get().find((item) => item.key === key);
  if (!target) return;
  if (target.minimized) openPopupChat(target);
  else set(chatStore.get().map((item) => (item.key === key ? { ...item, minimized: true, seenAt: Date.now() } : item)));
};
export const markPopupSeen = (key: string) =>
  set(chatStore.get().map((item) => (item.key === key ? { ...item, seenAt: Date.now() } : item)));
export const usePopupChats = () => chatStore.use();
