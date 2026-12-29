// Link tìm món trên từng sàn: quét bằng điện thoại thì mở trong app (hoặc web) của sàn.
import { appConfig } from '../../shared/config.ts';
import type { Shop } from '../chat/shopping.ts';

const SEARCH: Record<Shop, [string, string]> = {
  shopee: [appConfig.urls.shopeeSearch, 'keyword'],
  shopeefood: [appConfig.urls.shopeeFoodSearch, 'q'],
  grab: [appConfig.urls.grabFoodSearch, 'search'],
  tiktokshop: [appConfig.urls.tiktokSearch, 'q'],
  tiktok: [appConfig.urls.tiktokSearch, 'q'],
  lazada: [appConfig.urls.lazadaSearch, 'q'],
  tiki: [appConfig.urls.tikiSearch, 'q'],
};

export function shopLink(shop: Shop, item: string) {
  const [base, key] = SEARCH[shop];
  return `${base}?${new URLSearchParams({ [key]: item.slice(0, 100) })}`;
}

/** Giỏ hàng đi theo tài khoản, nên một mã mở giỏ là đủ cả danh sách. Chỉ những sàn có giỏ trên web. */
export const CARTS: Partial<Record<Shop, string>> = {
  shopee: appConfig.urls.shopeeCart,
  lazada: appConfig.urls.lazadaCart,
  tiki: appConfig.urls.tikiCart,
};
