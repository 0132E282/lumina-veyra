// Trợ lý bỏ món vào giỏ từ chat: chạy ngoài giao diện để đổi đoạn chat vẫn chạy tiếp. Mỗi lúc một việc.
import { useSyncExternalStore } from 'react';
import { invoke } from '@/shared/cliBridge';
import { askModel } from '@/features/agent/suggestReplies';
import { placeText, savedPlace } from '@/features/chat/location';
import { runShopAgent, type Page, type ShopAction } from '@/features/chat/shop-agent';
import { readIdentities } from '@/features/settings/ai-account';
import { guardClick, guardOrder } from '@/features/shopping/shop-guard';
import type { Address } from '@/features/shopping/addresses';
import { confirmDialog } from '@/shared/confirm';
import { SHOPS, shopAccount, type Shop } from '@/features/chat/shopping';

export type Run = { item: string; lines: string[]; running: boolean; result: string; cart?: Shop | null };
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

/** Một bước trên trình duyệt của sàn. Với tài khoản của trợ lý thì hỏi trước khi thêm vào giỏ, không bấm nút trả tiền. */
function stepper(shop: Shop, id: string, ai: boolean, geo: object | null, order: boolean) {
  let page: Page | null = null;
  return async (action: ShopAction) => {
    const label = action.action === 'click' ? page?.elements.find((item) => item.ref === action.ref)?.label : '';
    const check = order ? guardOrder : ai ? guardClick : null;
    const guard = check && label ? check(label) : 'free';
    if (guard === 'never') return { ...page!, note: 'Nút đặt hàng, thanh toán do người dùng tự bấm.' };
    if (guard === 'ask' && !(await confirmDialog(`Trợ lý muốn bấm “${label}” trên ${SHOPS[shop].name}. Cho phép?`)))
      return { ...page!, note: 'Người dùng không cho bấm nút này. Trả "ask".' };
    page = await invoke<Page>('shop_browser_step', { shop, id, ai, action: { ...action, ...(geo && { geo }) } });
    return page;
  };
}

/** Bỏ các món đã chọn vào giỏ rồi đưa mã QR mở giỏ. Không sang bước thanh toán. */
export async function fillCart(shop: Shop, items: string[], to: Address | null = null) {
  if (state.run?.running) return;
  // Có tài khoản Shopee của trợ lý thì dùng Chrome của trợ lý.
  const own = shop === 'shopee' ? readIdentities(localStorage).shopee?.key : undefined;
  const id = own ?? shopAccount(localStorage, shop);
  set({ item: items[0] ?? '', lines: [], running: !!id, result: '', cart: null });
  if (!id)
    return set({
      result: `Chưa nối ${SHOPS[shop].name}. Đăng nhập Shopee ở Cài đặt → Trợ lý AI; sàn khác chưa có chỗ đăng nhập.`,
    });
  const place = to ?? savedPlace();
  const saved = savedPlace();
  const geo = saved?.lat == null ? null : { lat: saved.lat, lng: saved.lng };
  try {
    const result = await runShopAgent({
      shop: SHOPS[shop].name,
      goal:
        (to
          ? 'Đặt hàng: thêm từng món vào giỏ, sang trang đặt hàng, điền người nhận, chọn thanh toán bằng chuyển khoản hoặc quét mã, rồi tạo đơn. Dừng ở mã thanh toán để người dùng tự quét; trả "done" kèm mã đơn và tổng tiền.'
          : 'Chỉ bỏ vào giỏ, KHÔNG sang thanh toán. Tìm và thêm từng món sau vào giỏ, đủ thì trả "done" kèm tên, giá từng món đã thêm.') +
        ` Cần chọn phân loại mà không rõ thì trả "ask".\n${items.join('\n')}` +
        (place && placeText(place) ? `\nGiao tới: ${placeText(place)}` : ''),
      ...(place && { receiver: place }),
      signal: new AbortController().signal,
      step: stepper(shop, id, !!own, geo, !!to),
      ask: askModel,
      report: (line) => set({ lines: [...state.run!.lines, line] }),
    });
    set({ result, running: false, cart: shop });
    if (!own) await invoke('shop_browser_open', { shop, id });
  } catch (error) {
    set({ result: typeof error === 'string' ? error : 'Không chạy được. Thử lại.', running: false });
  }
}
