// Lịch săn sale, lưu trên máy. Đến giờ thì trợ lý làm tới bước xác nhận rồi chờ người dùng.
import type { Shop } from '../chat/shopping';

export type Hunt = { id: string; shop: Shop; item: string; at: number; status: 'chờ' | 'đã chạy' | 'lỡ giờ' };
const KEY = 'lumina.sales';
/** Mở trước giờ sale một phút để kịp tìm món; trễ quá mười phút thì coi như lỡ. */
export const LEAD = 60_000;
export const LATE = 10 * 60_000;

export function savedHunts(storage: Pick<Storage, 'getItem'> = localStorage): Hunt[] {
  try {
    const rows = JSON.parse(storage.getItem(KEY) || '[]');
    return rows.filter((row: Hunt) => row?.id && row.shop && row.item && Number.isFinite(row.at));
  } catch {
    return [];
  }
}

export const saveHunts = (hunts: Hunt[]) => localStorage.setItem(KEY, JSON.stringify(hunts.slice(-30)));

/** Đánh dấu lịch đã lỡ và chọn lịch tới giờ (mỗi lần một lịch). */
export function dueHunt(hunts: Hunt[], now: number) {
  const next = hunts.map((hunt) =>
    hunt.status === 'chờ' && now > hunt.at + LATE ? { ...hunt, status: 'lỡ giờ' as const } : hunt,
  );
  return { hunts: next, due: next.find((hunt) => hunt.status === 'chờ' && now >= hunt.at - LEAD) };
}
