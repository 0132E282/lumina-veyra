// Sàn giả lập trong app: cùng vòng lặp trợ lý như sàn thật, không có tiền hay đơn hàng thật.
import type { Page, ShopAction } from '../chat/shop-agent';

const PRODUCTS = [
  { name: 'Cáp sạc Type-C 1m', price: 49_000 },
  { name: 'Tai nghe Bluetooth', price: 259_000 },
  { name: 'Trà sữa trân châu', price: 35_000 },
];
const PAY = ['Thanh toán khi nhận hàng (COD)', 'Chuyển khoản QR'];
const FIELDS = ['Tên người nhận', 'Số điện thoại', 'Địa chỉ'];

export type Demo = {
  screen: 'shop' | 'product' | 'checkout' | 'placed';
  query: string;
  item: number;
  cart: number[];
  pay: number;
  info: string[];
  note: string;
};
export const newDemo = (): Demo => ({
  screen: 'shop',
  query: '',
  item: -1,
  cart: [],
  pay: -1,
  info: ['', '', ''],
  note: '',
});

type Element = Page['elements'][number];
const money = (value: number) => value.toLocaleString('vi-VN') + 'đ';
const found = (query: string) =>
  PRODUCTS.map((product, index) => ({ ...product, index })).filter((product) =>
    query
      .toLowerCase()
      .split(/\s+/)
      .every((word) => product.name.toLowerCase().includes(word)),
  );

/** Trang hiện tại dưới dạng mà trợ lý đọc; giao diện cũng vẽ từ đây. */
export function demoPage(demo: Demo): Page {
  const elements: Element[] = [];
  const add = (label: string, kind = 'nút', picked = false) =>
    elements.push({ ref: elements.length, kind, label, ...(picked && { picked }) });
  let text = '';
  const product = PRODUCTS[demo.item];
  if (demo.screen === 'shop') {
    const list = found(demo.query);
    text = list.length ? 'Sản phẩm của sàn thử.' : 'Không có món này.';
    list.forEach((entry) => add(`${entry.name} · ${money(entry.price)}`));
    if (demo.cart.length) add(`Giỏ hàng (${demo.cart.length})`);
  } else if (demo.screen === 'product') {
    text = `${product!.name}, giá ${money(product!.price)}, phí giao ${money(15_000)}.`;
    add('Thêm vào giỏ');
    add('Mua ngay');
    add('Quay lại');
  } else if (demo.screen === 'checkout') {
    const items = demo.cart.map((index) => PRODUCTS[index]!);
    const total = items.reduce((sum, entry) => sum + entry.price, 15_000);
    text = `Đơn: ${items.map((entry) => entry.name).join(', ')}. Tổng ${money(total)}. ${FIELDS.map((field, i) => `${field}: ${demo.info[i] || 'chưa nhập'}`).join('; ')}.`;
    FIELDS.forEach((field, i) => add(demo.info[i] || field, 'ô nhập'));
    PAY.forEach((method, i) => add(method, 'nút', demo.pay === i));
    add('Đặt hàng');
  } else {
    text =
      demo.pay === 1 ? 'Đơn thử đã tạo, chờ quét QR giả. Không có tiền thật.' : 'Đơn thử đã tạo, trả khi nhận hàng.';
    add('Mua món khác');
  }
  return { url: 'demo://shop', title: 'Sàn thử', text, elements, note: demo.note };
}

/** `byUser`: chỉ người dùng được bấm Đặt hàng. */
export function demoStep(demo: Demo, action: ShopAction, byUser = false): Demo {
  const next = { ...demo, note: '' };
  if (action.action === 'search') return { ...next, screen: 'shop', query: action.query };
  if (action.action === 'back') return { ...next, screen: 'shop', query: '' };
  if (action.action !== 'click' && action.action !== 'type') return next;
  const element = demoPage(demo).elements[action.ref];
  if (!element) return { ...next, note: 'Phần tử không còn trên trang.' };
  if (action.action === 'type')
    return element.kind === 'ô nhập'
      ? { ...next, info: demo.info.map((value, i) => (i === action.ref ? action.text : value)) }
      : next;
  if (demo.screen === 'shop') {
    const entry = found(demo.query)[action.ref];
    return entry ? { ...next, screen: 'product', item: entry.index, pay: -1 } : { ...next, screen: 'checkout' };
  }
  if (demo.screen === 'product') {
    if (element.label === 'Quay lại') return { ...next, screen: 'shop', query: '' };
    const cart = [...demo.cart, demo.item];
    return element.label === 'Mua ngay'
      ? { ...next, screen: 'checkout', cart }
      : { ...next, screen: 'shop', query: '', cart };
  }
  if (demo.screen === 'placed') return newDemo();
  const pay = PAY.indexOf(element.label);
  if (pay >= 0) return { ...next, pay };
  if (element.label !== 'Đặt hàng') return next;
  if (!byUser) return { ...next, note: 'CHỐT ĐƠN: nút này do người dùng tự bấm.' };
  if (demo.pay < 0 || demo.info.some((value) => !value)) return { ...next, note: 'Còn thiếu thông tin hoặc cách trả.' };
  return { ...next, screen: 'placed' };
}
