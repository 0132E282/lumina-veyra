// Lumina-only "read-only account" mode, keyed by `channel:account` (never sent to the platform).
// Only Zalo enforces it for now; other channels return false.
// Read-only is the default for automated AI actions; it never blocks the user's own actions.
import { useSyncExternalStore } from 'react';

export type Store = Pick<Storage, 'getItem'>;

const prefix = 'lumina.account.readonly.v1.';
const event = 'lumina-account-readonly';

export const readOnlyKey = (account: string) => prefix + account;
export const readOnlySupported = (account: string) => /^zalo:\d{1,128}$/.test(account);

export function readOnlyValue(store: Store, account: string): boolean {
  if (!readOnlySupported(account)) return false;
  try {
    return store.getItem(readOnlyKey(account)) !== '0';
  } catch {
    return true;
  }
}

/** Numeric Zalo account ids explicitly allowed to send, from the stored key names. */
export function writableZaloIds(keys: string[], store: Store): string[] {
  return keys
    .filter((key) => key.startsWith(prefix + 'zalo:'))
    .map((key) => key.slice((prefix + 'zalo:').length))
    .filter((id) => readOnlySupported('zalo:' + id) && !readOnlyValue(store, 'zalo:' + id));
}

export function isAccountReadOnly(account: string | null | undefined): boolean {
  return !!account && readOnlyValue(localStorage, account);
}

/** Saves the setting; throws when storage is unavailable. */
export function saveAccountReadOnly(account: string, enabled: boolean) {
  if (!readOnlySupported(account)) return;
  localStorage.setItem(readOnlyKey(account), enabled ? '1' : '0');
  window.dispatchEvent(new Event(event));
}

// A conversation-level block also prevents automated sending.
// The conversation follows account permissions unless its own write mode is saved.
// Keyed by the chat scope ([account, thread] as JSON); Lumina-only, never sent to the platform.
const threadPrefix = 'lumina.thread.readonly.v1.';

export function threadReadOnlyValue(store: Store, scope: string | null | undefined): boolean {
  if (!scope) return false;
  try {
    return store.getItem(threadPrefix + scope) === '1';
  } catch {
    return true;
  }
}

/** Saves the conversation setting; throws when storage is unavailable. */
export function saveThreadReadOnly(scope: string, enabled: boolean) {
  if (enabled) localStorage.setItem(threadPrefix + scope, '1');
  else localStorage.removeItem(threadPrefix + scope);
  window.dispatchEvent(new Event(event));
}

export function useThreadReadOnly(scope: string | null | undefined): boolean {
  return useSyncExternalStore(subscribeReadOnly, () => threadReadOnlyValue(localStorage, scope));
}

export function subscribeReadOnly(update: () => void) {
  window.addEventListener(event, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(event, update);
    window.removeEventListener('storage', update);
  };
}

export function useAccountReadOnly(account: string | null | undefined): boolean {
  return useSyncExternalStore(subscribeReadOnly, () => isAccountReadOnly(account));
}
