// Giỏ riêng của Lumina, lưu trên máy này. Chưa đụng tới giỏ trên sàn cho tới khi người dùng bấm đưa lên.
import { useSyncExternalStore } from 'react';
import type { Pick } from '@/features/shopping/suggest';

/** Món trong giỏ; `option` là phân loại (size, màu) người dùng tự ghi. */
export type CartItem = Pick & { option?: string };

const KEY = 'lumina.cart';
const listeners = new Set<() => void>();

function load(): CartItem[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

let items = load();

function save(next: CartItem[]) {
  items = next.slice(0, 50);
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((listener) => listener());
}

export const useCart = () =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => items,
  );

export const removeFromCart = (link: string) => save(items.filter((item) => item.link !== link));

export const setCartOption = (link: string, option: string) =>
  save(items.map((item) => (item.link === link ? { ...item, option } : item)));

export function toggleCart(pick: Pick) {
  if (items.some((item) => item.link === pick.link)) return removeFromCart(pick.link);
  save([...items, pick]);
}
