import { showChatNotice } from '@/features/inbox/ChatNotice';
import { createStore } from '@/store/createStore';

/**
 * Nhắc hẹn: dữ liệu riêng của Lumina, lưu cục bộ (localStorage `veyra.reminders.v1`)
 * cho mọi kênh/tài khoản/hội thoại. Không đồng bộ lên nền tảng chat hay Google Calendar.
 */
export type Reminder = {
  id: string;
  scope: string;
  account: string;
  name: string;
  text: string;
  at: number;
  repeat?: string;
  done?: boolean;
};
const key = 'veyra.reminders.v1';

export function advance(reminder: Reminder, now: number): Reminder {
  if (reminder.done || reminder.at > now) return reminder;
  if (!reminder.repeat) return { ...reminder, done: true };
  const date = new Date(reminder.at);
  const days = reminder.repeat === 'WEEKLY' ? 7 : 1;
  do {
    date.setDate(date.getDate() + days);
  } while (date.getTime() <= now);
  return { ...reminder, at: date.getTime() };
}
export const byTime = (left: Reminder, right: Reminder) => left.at - right.at;
function load(): Reminder[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(rows)
      ? rows.filter(
          (item) => typeof item?.scope === 'string' && Number.isFinite(item.at) && typeof item.text === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

// Saga ghi localStorage sau mỗi lần đổi; ghi lỗi thì báo và hoàn tác về bản đã lưu gần nhất.
let saved = load();
function persist(value: Reminder[]) {
  if (value === saved) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    saved = value;
  } catch {
    showChatNotice('Không lưu được nhắc hẹn.');
    store.set(saved);
  }
}
const store = createStore<Reminder[]>('reminders', saved, { persist });

export const subscribeReminders = store.subscribe;
/** Danh sách nhắc hẹn của mọi scope (tham chiếu ổn định tới khi dữ liệu đổi). */
export const getReminders = store.get;
/** Cập nhật ngay; lưu localStorage do saga làm. */
export function saveReminders(next: Reminder[]) {
  store.set(next);
  return true;
}
export const useAllReminders = store.use;
