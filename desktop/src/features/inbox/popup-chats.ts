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
export type PopupLayout = { expanded: PopupChat[]; minimized: PopupChat[] };

export function popupLayouts(chats: PopupChat[]) {
  const layouts: Record<PopupChat['channel'], PopupLayout> = {
    zalo: { expanded: [], minimized: [] },
    messenger: { expanded: [], minimized: [] },
  };
  for (const chat of chats) {
    const channel = chat.channel === 'zalo' ? 'zalo' : 'messenger';
    const layout = layouts[channel];
    (chat.minimized ? layout.minimized : layout.expanded).push(chat);
  }
  return layouts;
}
const MAX_CHATS = 6;
const MAX_EXPANDED = 3;
const WINDOW_WIDTH = 400;
const WINDOW_GAP = 12;
const BUBBLE_COLUMN = 48 + WINDOW_GAP;
// How many windows fit side by side: narrow screens (<= 900px) get one so the main chat stays visible.
const maxExpanded = () => {
  if (!('window' in globalThis)) return MAX_EXPANDED;
  if (window.innerWidth <= 900) return 1;
  const fit = Math.floor((window.innerWidth - 32 - BUBBLE_COLUMN) / (WINDOW_WIDTH + WINDOW_GAP));
  return Math.max(1, Math.min(MAX_EXPANDED, fit));
};
const chatStore = createStore<PopupChat[]>('popupChats', []);
const set = (next: PopupChat[]) => chatStore.set(next);

// Key of the conversation open in the main chat area (same format as `PopupChat.key`), or null.
let mainOpenKey: string | null = null;
const appFocused = () => !('document' in globalThis) || document.hasFocus();
const openedInMain = (key: string) => mainOpenKey === key;
export function openPopupChat(chat: Omit<PopupChat, 'minimized' | 'seenAt'>) {
  if (!shouldShowPopup({ openedInMain: openedInMain(chat.key), appFocused: appFocused() })) return;
  const existing = chatStore.get().find((item) => item.key === chat.key);
  const next = existing
    ? chatStore.get().map((item) => (item.key === chat.key ? { ...item, ...chat, minimized: false } : item))
    : [...chatStore.get(), { ...chat, minimized: false, seenAt: Date.now() }];
  set(trimPopups(minimizeOverflow(next), chat.key));
}
function minimizeOverflow(chats: PopupChat[]) {
  let extra = chats.filter((chat) => !chat.minimized).length - maxExpanded();
  return chats.map((chat) => {
    if (chat.minimized || extra <= 0) return chat;
    extra--;
    return { ...chat, minimized: true, seenAt: Date.now() };
  });
}
function trimPopups(chats: PopupChat[], opened: string) {
  if (chats.length <= MAX_CHATS) return chats;
  const visible = chats.filter((chat) => !chat.minimized || chat.key === opened);
  if (visible.length >= MAX_CHATS) return chats.slice(-MAX_CHATS);
  return chats.filter((chat, index) => index >= chats.length - MAX_CHATS || !chat.minimized);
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
if ('window' in globalThis)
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
