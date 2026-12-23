import { useSyncExternalStore } from 'react';
import { showChatNotice } from '@/features/inbox/ChatNotice';

/**
 * Nhắc hẹn: dữ liệu riêng của Lumina, lưu cục bộ (localStorage `veyra.reminders.v1`)
 * cho mọi kênh/tài khoản/hội thoại. Không đồng bộ lên nền tảng chat hay Google Calendar.
 */
export type Reminder = { id: string; scope: string; account: string; name: string; text: string; at: number; repeat?: string; done?: boolean };
const key = 'veyra.reminders.v1';
const listeners = new Set<() => void>();

export function advance(r: Reminder, now: number): Reminder {
  if (r.done || r.at > now) return r;
  if (!r.repeat) return { ...r, done: true };
  const date = new Date(r.at);
  const days = r.repeat === 'WEEKLY' ? 7 : 1;
  do { date.setDate(date.getDate() + days); } while (date.getTime() <= now);
  return { ...r, at: date.getTime() };
}
export const byTime = (a: Reminder, b: Reminder) => a.at - b.at;
function load(): Reminder[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(rows) ? rows.filter(r => typeof r?.scope === 'string' && Number.isFinite(r.at) && typeof r.text === 'string') : [];
  } catch { return []; }
}
let items = load();
export function subscribeReminders(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
/** Danh sách nhắc hẹn của mọi scope (tham chiếu ổn định tới khi dữ liệu đổi). */
export const getReminders = () => items;
export function saveReminders(next: Reminder[]) {
  try { localStorage.setItem(key, JSON.stringify(next)); }
  catch { showChatNotice('Không lưu được nhắc hẹn.'); return false; }
  items = next;
  listeners.forEach(fn => fn());
  return true;
}
export const useAllReminders = () => useSyncExternalStore(subscribeReminders, getReminders);
