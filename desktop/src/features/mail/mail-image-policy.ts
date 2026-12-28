// "Always load remote images from this sender" choice.
// Source/storage: Lumina-only preference in this device's localStorage (key below), keyed by mail account + sender
// address. It never changes the mailbox on the server and is not shared between accounts.
import type { JsonValue } from '@/shared/json';

const KEY = 'lumina.mail.remote-images.v1';

type Store = Record<string, string[]>;

function read(): Store {
  try {
    const parsed: JsonValue = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

const norm = (value: string) => value.trim().toLowerCase();

export function remoteImagesAllowed(account: string, sender: string): boolean {
  const who = norm(sender);
  return !!who && (read()[norm(account)] ?? []).includes(who);
}

export function allowRemoteImagesFrom(account: string, sender: string): void {
  const accountKey = norm(account),
    who = norm(sender);
  if (!accountKey || !who) return;
  const store = read();
  const list = store[accountKey] ?? [];
  if (list.includes(who)) return;
  store[accountKey] = [...list, who].slice(-500);
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* storage full or unavailable: the choice then only lasts for this view */
  }
}
