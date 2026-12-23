import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { ThreadPref } from '@/features/inbox/channel';
import { showChatNotice } from '@/features/inbox/ChatNotice';

const key = 'lumina-inbox-thread-prefs';
function load(): Record<string, ThreadPref> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
let prefs = load();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useThreadPreferences = () => useSyncExternalStore(subscribe, () => prefs);

function patch(ids: string[], changes: ThreadPref) {
  if (!ids.length) return;
  const next = { ...prefs };
  for (const id of ids) {
    const value = { ...prefs[id], ...changes };
    if (value.pinned || value.unread || value.hiddenAt || value.readAt) next[id] = value;
    else delete next[id];
  }
  try { localStorage.setItem(key, JSON.stringify(next)); }
  catch { showChatNotice('Không lưu được tùy chọn hội thoại trên máy.'); }
  prefs = next;
  listeners.forEach(fn => fn());
}
export const updatePref = (id: string, changes: ThreadPref) => patch([id], changes);
export const markListRead = (ids: string[]) => patch(ids, { unread: false, readAt: Date.now() });

export function removeFromList(ids: string[]) {
  const now = Date.now();
  patch(ids, { hiddenAt: now, unread: false, readAt: now });
}

// Only the live event path calls this. Restoring cached history must not change unread state.
let activeThread: string | undefined;
export function receiveLocalMessage(id: string, timestamp: number) {
  if (prefs[id]?.unread || (timestamp && timestamp <= (prefs[id]?.readAt ?? 0))) return;
  if (activeThread === id && document.hasFocus()) return;
  updatePref(id, { unread: true });
}

export function useActiveThread(id?: string) {
  useLayoutEffect(() => {
    if (!id) return;
    activeThread = id;
    const read = () => {
      if (document.hasFocus() && prefs[id]?.unread) markListRead([id]);
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      window.removeEventListener('focus', read);
      if (activeThread === id) activeThread = undefined;
    };
  }, [id]);
}
