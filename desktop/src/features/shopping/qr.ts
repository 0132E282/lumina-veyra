// Link tìm món trên từng sàn: quét bằng điện thoại thì mở trong app (hoặc web) của sàn.
import type { Shop } from '../chat/shopping.ts';

const SEARCH: Record<Shop, [string, string]> = {
  shopee: ['https://shopee.vn/search', 'keyword'],
  shopeefood: ['https://shopeefood.vn/ho-chi-minh/danh-sach-dia-diem-giao-tan-noi', 'q'],
  grab: ['https://food.grab.com/vn/vi/restaurants', 'search'],
  tiktokshop: ['https://www.tiktok.com/search', 'q'],
  lazada: ['https://www.lazada.vn/catalog/', 'q'],
  tiki: ['https://tiki.vn/search', 'q'],
};

export function shopLink(shop: Shop, item: string) {
  const [base, key] = SEARCH[shop];
  return `${base}?${new URLSearchParams({ [key]: item.slice(0, 100) })}`;
}

/** Giỏ hàng đi theo tài khoản, nên một mã mở giỏ là đủ cả danh sách. Chỉ những sàn có giỏ trên web. */
export const CARTS: Partial<Record<Shop, string>> = {
  shopee: 'https://shopee.vn/cart',
  lazada: 'https://cart.lazada.vn/cart',
  tiki: 'https://tiki.vn/checkout/cart',
};
