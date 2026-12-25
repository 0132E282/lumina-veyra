import { useSyncExternalStore } from 'react';

// Tùy chọn riêng của Lumina, lưu cục bộ trên máy; không ghi lên kênh chat.
const KEY = 'lumina.chat.emoticons.v1';
const EVENT = 'lumina-emoticons';

export function emoticonsEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setEmoticonsEnabled(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void) {
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useEmoticonsEnabled() {
  return useSyncExternalStore(subscribe, emoticonsEnabled, () => true);
}
