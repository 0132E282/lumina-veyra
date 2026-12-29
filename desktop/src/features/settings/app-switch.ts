import { useSyncExternalStore } from 'react';

/**
 * Công tắc bật/tắt từng app trong Cài đặt → Kết nối. Nguồn: người dùng; lưu trên máy này (`lumina.apps.off`).
 * Tắt: ẩn kênh khỏi Hộp thư, trợ lý không gợi ý sàn đó. Tài khoản đã đăng nhập giữ nguyên.
 */
const KEY = 'lumina.apps.off';
const CHANGED = 'lumina-apps-changed';

function read(): string {
  try {
    return localStorage.getItem(KEY) || '[]';
  } catch {
    return '[]';
  }
}
export function appsOff(): string[] {
  try {
    const value: unknown = JSON.parse(read());
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export function setAppOn(id: string, on: boolean) {
  const rest = appsOff().filter((item) => item !== id);
  localStorage.setItem(KEY, JSON.stringify(on ? rest : [...rest, id]));
  window.dispatchEvent(new Event(CHANGED));
}
const subscribe = (listener: () => void) => {
  window.addEventListener(CHANGED, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener('storage', listener);
  };
};
export function useAppsOff(): string[] {
  useSyncExternalStore(subscribe, read);
  return appsOff();
}
