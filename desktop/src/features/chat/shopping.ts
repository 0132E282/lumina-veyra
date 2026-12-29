// Mua sắm theo yêu cầu: AI tìm và gợi ý, app mở trang tìm kiếm trong tài khoản đã nối. Người dùng tự đặt.
export const SHOPS = {
  shopee: { name: 'Shopee', match: /shop(?:pe+|e+|be+)(?![a-z])(?!\s*food)/ },
  shopeefood: { name: 'ShopeeFood', match: /shop+ee?\s*food/ },
  grab: { name: 'Grab', match: /grab(\s*food)?/ },
  tiktokshop: { name: 'TikTok Shop', match: /tik\s*tok\s*shop(?![a-z])/ },
  tiktok: { name: 'TikTok', match: /tik\s*tok(?!\s*shop|[a-z])/ },
  lazada: { name: 'Lazada', match: /lazada/ },
  tiki: { name: 'Tiki', match: /tiki/ },
};
export type Shop = keyof typeof SHOPS;

export const isTikTokShop = (shop: Shop) => shop === 'tiktok' || shop === 'tiktokshop';

export function shoppingProfiles(storage: Pick<Storage, 'getItem'>, shop: Shop): { id: string; name: string }[] {
  if (!isTikTokShop(shop)) return [];
  try {
    const rows: unknown = JSON.parse(storage.getItem('veyra.web.accounts.' + shop) || '[]');
    if (!Array.isArray(rows)) return [];
    const profiles = new Map<string, { id: string; name: string }>();
    for (const row of rows) {
      if (
        typeof row?.id === 'string' &&
        /^[a-f0-9]{32}$/.test(row.id) &&
        typeof row.name === 'string' &&
        row.mcpLoginConfirmed === true &&
        row.loggedOut !== true
      ) {
        profiles.set(row.id, { id: row.id, name: row.name });
      }
    }
    return Array.from(profiles.values());
  } catch {
    return [];
  }
}

const LEAD = /^(?:(?:bạn|em|giúp|hãy|cho)\s+)?(?:(?:tôi|mình|anh|chị)\s+)?(?:muốn\s+|cần\s+)?/;
const BUY = /^(tạo đơn|lên đơn|so sánh giá|tìm mua|đặt mua|gợi ý mua|mua|order|đặt món|đặt đồ)(?=\s)/;
const LOOK = /^(so sánh|tìm|kiếm|gợi ý|đặt|xem)(?=\s)/;

/** Câu bắt đầu bằng ý mua, so sánh giá, hoặc tìm kèm tên sàn thì là yêu cầu mua sắm. */
export function shoppingRequest(text: string) {
  const said = text.trim().toLowerCase().normalize('NFC').replace(LEAD, '');
  const names = (Object.keys(SHOPS) as Shop[]).map((id) => SHOPS[id].match.source).join('|');
  // “trên shopee, lazada và tiki” là một cụm chỉ nơi mua.
  const where = new RegExp(`(?:trên|ở|bên|qua|giữa)\\s+(?:${names})(?:\\s*(?:,|và|với|hoặc)\\s*(?:${names}))*`, 'g');
  const places = said.match(where)?.join(' ') ?? '';
  const shops = (Object.keys(SHOPS) as Shop[]).filter((id) => SHOPS[id].match.test(places));
  const verb = BUY.exec(said) ?? (shops.length ? LOOK.exec(said) : null);
  if (!verb) return null;
  const query = said
    .slice(verb[0].length)
    .replace(where, ' ')
    // Tiêu chí so sánh để AI đọc, không đưa vào ô tìm kiếm.
    .replace(/\s+theo\s.*$/, ' ')
    .replace(/(\s+(giúp|cho)\s+(tôi|mình|anh|chị|em))|\s+(nhé|nha|đi)\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (query) return { shops, query: query.slice(0, 100), compare: verb[0].startsWith('so sánh') };
  return null;
}

/** Đặt xe chỉ làm được trên điện thoại: AI soạn sẵn đơn, người dùng tự đặt. */
export const asksRide = (text: string) =>
  /^\s*(?:(?:bạn|em|giúp|hãy)\s+)?(?:(?:tôi|mình)\s+)?(?:muốn\s+|cần\s+)?(đặt xe|gọi xe|book xe|đặt (grab\s?(bike|car)|xanh\s?sm)|so sánh giá xe|giá xe (grab|xanh\s?sm))/i.test(
    text.normalize('NFC'),
  );

export const rideNote = (place: string) =>
  `\n\n(Yêu cầu đặt xe: soạn sẵn đơn gồm điểm đón, điểm đến, loại xe; tra giá cước công khai của Grab và Xanh SM và so sánh, ghi rõ là giá ước tính, không bịa. ${place ? `Điểm đón mặc định: ${place}.` : 'Chưa có điểm đón thì hỏi.'} Bạn không đặt xe được: người dùng mở app Grab hoặc Xanh SM trên điện thoại để đặt và trả tiền.)`;

/** Hồ sơ đã nối trong Cài đặt → Kết nối. */
export function shopAccount(storage: Pick<Storage, 'getItem'>, shop: Shop): string | null {
  try {
    const rows = JSON.parse(storage.getItem('veyra.web.accounts.' + shop) || '[]');
    const available = rows.filter((row: { id?: string; loggedOut?: boolean }) => row?.id && !row.loggedOut);
    if (isTikTokShop(shop) && available.length !== 1) return null;
    const id: unknown = available[0]?.id;
    if (typeof id === 'string') return id;
  } catch {
    return null;
  }
  return null;
}

/** Dạng trả lời để app dựng thẻ sản phẩm. */
export const PRODUCTS_NOTE =
  'Đưa các món trong đúng một khối ```products chứa mảng JSON [{"name":"tên thật của món như trên trang bán","url":"https://… trang của đúng món đó trên sàn, không phải trang so sánh giá","price":"giá","note":"một ý ngắn"}], không lập bảng hay liệt kê lại; không tra được link thì để "url" trống. Không bịa tên, giá, đánh giá hay link.';

/** Phần dặn AI kèm yêu cầu mua sắm. */
export function shoppingNote(shops: Shop[], compare: boolean, off: string[] = []) {
  const names = (ids: Shop[]) => ids.map((id) => SHOPS[id].name).join(', ');
  const on = shops.filter((id) => !off.includes(id));
  const closed = (Object.keys(SHOPS) as Shop[]).filter((id) => off.includes(id));
  const where = on.length ? names(on) : 'các sàn ở Việt Nam';
  const skip = closed.length ? ` Không dùng các sàn người dùng đã tắt: ${names(closed)}.` : '';
  const task = compare
    ? `so sánh các lựa chọn trên ${where} theo tiêu chí người dùng nêu; không nêu thì theo giá, đánh giá, lượt bán, phí giao, bảo hành, ghi vào "note". Sau danh sách chọn một lựa chọn và nói vì sao. Mục không tra được thì ghi “chưa rõ”`
    : `gợi ý 3–5 lựa chọn trên ${where} kèm giá tham khảo`;
  return `\n\n(Yêu cầu mua sắm: ${task}. ${PRODUCTS_NOTE} Người dùng bấm chọn món để lấy mã QR rồi mua trên điện thoại.${skip})`;
}
