// Sổ địa chỉ giao hàng của Lumina, lưu trên máy này.
import { savedPlace } from '@/features/chat/location';

export type Address = { id: string; name: string; phone: string; address: string };
const KEY = 'lumina.addresses';

export function savedAddresses(): Address[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(value) && value.length) return value;
  } catch {
    return [];
  }
  // Chưa có sổ thì lấy vị trí giao hàng đã lưu trong Cài đặt.
  const place = savedPlace();
  return place?.address
    ? [{ id: 'place', name: place.name ?? '', phone: place.phone ?? '', address: place.address }]
    : [];
}

/** Sửa địa chỉ đang chọn hoặc thêm mới; địa chỉ vừa dùng lên đầu. */
export function saveAddress(entry: Address) {
  const rest = savedAddresses().filter((item) => item.id !== entry.id);
  localStorage.setItem(KEY, JSON.stringify([entry, ...rest].slice(0, 10)));
}
