// Đặt đồ ăn, đặt xe, tìm quán gần đây: hàm thuần để nhận biết và dặn AI. App không đặt hay thanh toán được.
import { parseCoords } from './location.ts';
import { asksRide, shoppingRequest } from './shopping.ts';

export type OrderKind = 'ride' | 'food' | 'nearby';
export type OrderPlaces = { from: string; to: string };

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const DISH = '(do an|mon|com|pho|bun|banh|tra sua|ca phe|cafe|pizza|ga ran|an trua|an toi|an sang)';
const RIDE = /\b(dat|goi|book) (xe|grab ?(bike|car)|xanh ?sm)\b|\bdon (minh|toi|anh|chi|em) (o|tai)\b/;
const FOOD = new RegExp(`\\b(dat|goi|order|ship|mua)\\b.*\\b${DISH}\\b|\\bship (cho|den|toi|qua)\\b`);
const NEARBY = /\b(quan|tiem|nha hang|cho an)\b.*\b(gan (toi|minh|day|nha)|quanh day)\b/;
const MESSAGES = /\b(tin nhan|nhan tin)\b/;
const ACT = /\b(dat|goi|order|book|xu ly|giup|dia chi|chot|len don)\b/;

const foodShop = (text: string) =>
  !!shoppingRequest(text)?.shops.some((shop) => shop === 'shopeefood' || shop === 'grab');

export function orderKind(text: string): OrderKind | null {
  const value = fold(text);
  if (MESSAGES.test(value)) return null;
  if (asksRide(text) || RIDE.test(value)) return 'ride';
  if (NEARBY.test(value)) return 'nearby';
  if (FOOD.test(value) || foodShop(text)) return 'food';
  return null;
}

/** Hội thoại được chọn: câu hỏi nêu rõ, hoặc nhờ xử lý khi mấy tin gần nhất nói về đặt món, đặt xe. */
export function chatOrderKind(question: string, lines: string[]): OrderKind | null {
  const own = orderKind(question);
  if (own || !ACT.test(fold(question))) return own;
  const recent = lines.slice(-10).map((line) => orderKind(line.slice(line.indexOf(' · ') + 3)));
  return recent.reverse().find((kind) => kind !== null) ?? null;
}

const MAP_LINK = /https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.com|(www\.)?google\.com(\.vn)?\/maps)\S*/i;

/** Vị trí người kia gửi trong hội thoại (link Google Maps hoặc toạ độ), mới nhất trước. */
export function sharedPlaces(lines: string[]): string[] {
  const found = lines
    .filter((line) => !line.startsWith('Tôi · '))
    .map((line) => {
      const link = MAP_LINK.exec(line)?.[0];
      const coords = parseCoords(line);
      return link ?? (coords ? `${coords.lat}, ${coords.lng}` : '');
    });
  return [...new Set(found.filter(Boolean).reverse())].slice(0, 3);
}

/** Link mở Google Maps: link Maps giữ nguyên, địa chỉ và toạ độ thành trang tìm kiếm. Không cần key. */
export const mapsUrl = (place: string) =>
  MAP_LINK.exec(place)?.[0] ?? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place.trim());

/** Link chỉ đường Google Maps. Không cần key; app không đọc được quãng đường hay thời gian. */
export const directionsUrl = (from: string, to: string) =>
  'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', origin: from.trim(), destination: to.trim() });

const TASKS: Record<OrderKind, string> = {
  food: 'đặt đồ ăn: món và số lượng, địa chỉ giao, thời gian, người nhận và số điện thoại',
  ride: 'đặt xe: loại xe, điểm đón, điểm đến, thời gian, người đi và số điện thoại',
  nearby: 'tìm quán gần vị trí: vài quán có thật kèm địa chỉ và link nguồn; không tra được thì nói rõ',
};

const PLACE_LABELS: Record<OrderKind, [string, string]> = {
  food: ['Địa chỉ giao', 'Quán'],
  ride: ['Điểm đón', 'Điểm đến'],
  nearby: ['Vị trí của người dùng', 'Khu vực cần tìm'],
};

export const placeLabels = (kind: OrderKind) => PLACE_LABELS[kind];

export function orderNote(kind: OrderKind, places: OrderPlaces, privateChat: boolean) {
  const chosen = [places.from, places.to].map((place, index) =>
    place ? `\n${PLACE_LABELS[kind][index]}: ${place} — [Mở Google Maps](${mapsUrl(place)})` : '',
  );
  const scope = privateChat ? ' Chỉ lấy thông tin trong hội thoại này, không tra web.' : '';
  return (
    `\n\n(Yêu cầu ${TASKS[kind]}. Phân tích yêu cầu và ngữ cảnh trước, rồi trình bày từng mục.${scope} ` +
    'Mục chưa có thì ghi “chưa rõ” và hỏi; không bịa địa chỉ. Mỗi địa chỉ kèm link ' +
    '[Mở Google Maps](https://www.google.com/maps/search/?api=1&query=<địa chỉ đã mã hóa URL>). ' +
    'Bạn không đặt hay thanh toán được: người dùng tự xác nhận trong Grab, Xanh SM hoặc ShopeeFood.' +
    `${chosen.join('')}` +
    (kind === 'ride' && places.from && places.to
      ? `\n[Chỉ đường trên Google Maps](${directionsUrl(places.from, places.to)})`
      : '') +
    ')'
  );
}
