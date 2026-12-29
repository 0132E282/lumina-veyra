// AI gợi ý sản phẩm; người dùng bấm chọn để lấy mã QR. Chỉ tin link đúng tên miền của sàn.
import { SHOPS, type Shop } from '../chat/shopping.ts';
import { shopLink } from './qr.ts';

const HOSTS: Record<Shop, string> = {
  shopee: 'shopee.vn',
  shopeefood: 'shopeefood.vn',
  grab: 'grab.com',
  tiktokshop: 'tiktok.com',
  tiktok: 'tiktok.com',
  lazada: 'lazada.vn',
  tiki: 'tiki.vn',
};
const shops: Shop[] = (Object.keys(SHOPS) as Shop[]).filter((shop) => shop !== 'tiktok');

/** `link` dẫn thẳng tới món nếu `direct`, không thì là trang tìm món đó trên sàn. */
export type Pick = { label: string; link: string; direct: boolean; shop: Shop; name: string };

export function shopOf(link: string): Shop | null {
  try {
    const { protocol, hostname } = new URL(link);
    if (protocol !== 'https:') return null;
    return shops.find((shop) => hostname === HOSTS[shop] || hostname.endsWith('.' + HOSTS[shop])) ?? null;
  } catch {
    return null;
  }
}

/** Link sản phẩm của các sàn nằm trong một câu trả lời. */
export function linksIn(text: string): Pick[] {
  const found = new Map<string, Pick>();
  for (const match of text.matchAll(/\[([^\]\n]+)\]\((https:[^)\s]+)\)|(https:\/\/[^\s<>)|\]"]+)/g)) {
    const link = (match[2] ?? match[3]!).replace(/[.,;:]+$/, '');
    const shop = shopOf(link);
    if (shop && !found.has(link))
      found.set(link, {
        label: match[1] ?? `${SHOPS[shop].name} · món ${found.size + 1}`,
        name: match[1] ?? link,
        link,
        shop,
        direct: true,
      });
  }
  return [...found.values()].slice(0, 10);
}

export const suggestPrompt = (want: string) =>
  `Gợi ý tối đa 6 sản phẩm đáng mua cho: “${want}”, trên Shopee, Lazada, Tiki hoặc TikTok Shop (đồ ăn thì ShopeeFood). Tra web nếu được. Trả về CHỈ mảng JSON: [{"name":"tên món","shop":"${shops.join('|')}","price":"giá tham khảo","why":"một ý ngắn","url":"link sản phẩm nếu tra được, không thì để trống"}]. Không bịa link hay giá.`;

export function parseSuggestions(answer: string): Pick[] {
  try {
    const rows = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1));
    return rows
      .filter((row: { name?: unknown }) => typeof row?.name === 'string' && row.name.trim())
      .slice(0, 6)
      .map((row: Record<string, string>) => {
        const shop = shops.includes(row.shop as Shop) ? (row.shop as Shop) : 'shopee';
        const direct = typeof row.url === 'string' && shopOf(row.url) === shop;
        const label = [row.name, SHOPS[shop].name, row.price, row.why].filter(Boolean).join(' · ');
        return { label, name: row.name!, shop, link: direct ? row.url! : shopLink(shop, row.name!), direct };
      });
  } catch {
    return [];
  }
}
