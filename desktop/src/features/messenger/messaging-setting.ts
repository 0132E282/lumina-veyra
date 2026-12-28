// Lumina UI preference for one Messenger browser slot; it does not change Facebook settings.
import { useSyncExternalStore } from 'react';
const prefix = 'lumina.messenger.messaging.v1.';
const event = 'lumina-messenger-messaging';
export function messagingEnabled(slot: string): boolean {
  try { return localStorage.getItem(prefix + slot) !== '0'; }
  catch { return false; }
}
export function setMessagingEnabled(slot: string, enabled: boolean) {
  localStorage.setItem(prefix + slot, enabled ? '1' : '0');
  window.dispatchEvent(new Event(event));
}
function subscribe(callback: () => void) {
  window.addEventListener(event, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(event, callback); window.removeEventListener('storage', callback); };
}
export function useMessagingChanges() {
  return useSyncExternalStore(subscribe, () => {
    try { return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).sort().map((key) => `${key}:${localStorage.getItem(key)}`).join('|'); }
    catch { return 'unavailable'; }
  });
}
