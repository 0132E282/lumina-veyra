// Trợ lý bỏ món vào giỏ từ chat: chạy ngoài giao diện để đổi đoạn chat vẫn chạy tiếp. Mỗi lúc một việc.
import { useSyncExternalStore } from 'react';
import { invoke } from '@/shared/cliBridge';
import { askModel } from '@/features/agent/suggestReplies';
import { placeText, savedPlace } from '@/features/chat/location';
import { runShopAgent, type Page } from '@/features/chat/shop-agent';
import { SHOPS, shopAccount, type Shop } from '@/features/chat/shopping';

export type Run = { lines: string[]; running: boolean; result: string; cart?: Shop | null };
let state: { run?: Run } = {};
const listeners = new Set<() => void>();
function set(patch: Partial<Run>) {
  state = { run: { ...state.run!, ...patch } };
  listeners.forEach((listener) => listener());
}
export const useShopping = () =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => state,
  );

/** Bỏ các món đã chọn vào giỏ rồi đưa mã QR mở giỏ. Không sang bước thanh toán. */
export async function fillCart(shop: Shop, items: string[]) {
  if (state.run?.running) return;
  const id = shopAccount(localStorage, shop);
  set({ lines: [], running: !!id, result: '', cart: null });
  if (!id) return set({ result: `Chưa nối ${SHOPS[shop].name}. Đăng nhập ở Cài đặt → Kết nối → Mua sắm.` });
  const place = savedPlace();
  const geo = place?.lat == null ? null : { lat: place.lat, lng: place.lng };
  try {
    const result = await runShopAgent({
      shop: SHOPS[shop].name,
      goal:
        `Chỉ bỏ vào giỏ, KHÔNG sang thanh toán. Tìm và thêm từng món sau vào giỏ, đủ thì trả "done" kèm tên, giá từng món đã thêm. Cần chọn phân loại mà không rõ thì trả "ask".\n${items.join('\n')}` +
        (place && placeText(place) ? `\nGiao tới: ${placeText(place)}` : ''),
      ...(place && { receiver: place }),
      signal: new AbortController().signal,
      step: (action) => invoke<Page>('shop_browser_step', { shop, id, action: { ...action, ...(geo && { geo }) } }),
      ask: askModel,
      report: (line) => set({ lines: [...state.run!.lines, line] }),
    });
    set({ result, running: false, cart: shop });
    await invoke('shop_browser_open', { shop, id });
  } catch (error) {
    set({ result: typeof error === 'string' ? error : 'Không chạy được. Thử lại.', running: false });
  }
}
