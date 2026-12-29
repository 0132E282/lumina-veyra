import type { ThreadPref } from '@/features/inbox/channel';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { shouldFlagUnread } from '@/features/inbox/unread-count';
import { createStore } from '@/store/createStore';
import { useLayoutEffect } from 'react';

const key = 'lumina-inbox-thread-prefs';
function load(): Record<string, ThreadPref> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
// Ghi localStorage do saga chạy sau mỗi lần đổi (xem createStore).
function savePrefs(value: Record<string, ThreadPref>) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    showChatNotice('Không lưu được tùy chọn hội thoại trên máy.');
  }
}
const prefStore = createStore('threadPrefs', load(), { persist: savePrefs });
export const useThreadPreferences = () => prefStore.use();

function patch(ids: string[], changes: ThreadPref) {
  if (!ids.length) return;
  const prefs = prefStore.get();
  const next = { ...prefs };
  for (const id of ids) {
    const value = { ...prefs[id], ...changes };
    if (value.pinned || value.unread || value.hiddenAt || value.readAt) next[id] = value;
    else delete next[id];
  }
  prefStore.set(next);
}
export const updatePref = (id: string, changes: ThreadPref) => patch([id], changes);
export const markListRead = (ids: string[]) => patch(ids, { unread: false, readAt: Date.now() });

export function removeFromList(ids: string[]) {
  const now = Date.now();
  patch(ids, { hiddenAt: now, unread: false, readAt: now });
}

// Only the live event path calls this. Restoring cached history must not change unread state.
let activeThread: string | null = null;
export function receiveLocalMessage(id: string, timestamp: number) {
  if (shouldFlagUnread(prefStore.get()[id], timestamp, activeThread === id, document.hasFocus()))
    updatePref(id, { unread: true });
}

export function useActiveThread(id?: string | null) {
  useLayoutEffect(() => {
    if (!id) return;
    activeThread = id;
    const read = () => {
      if (document.hasFocus() && prefStore.get()[id]?.unread) markListRead([id]);
    };
    read();
    window.addEventListener('focus', read);
    // The open conversation must never stay unread while the window is focused (e.g. a flag set just before focus returned).
    const unsubscribe = prefStore.subscribe(read);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', read);
      if (activeThread === id) activeThread = null;
    };
  }, [id]);
}
