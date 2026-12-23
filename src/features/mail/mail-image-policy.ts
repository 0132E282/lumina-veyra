// "Always load remote images from this sender" choice.
// Source/storage: Lumina-only preference in this device's localStorage (key below), keyed by mail account + sender
// address. It never changes the mailbox on the server and is not shared between accounts.
const KEY = 'lumina.mail.remote-images.v1';

type Store = Record<string, string[]>;

function read(): Store {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Store : {};
  } catch { return {}; }
}

const norm = (value: string) => value.trim().toLowerCase();

export function remoteImagesAllowed(account: string, sender: string): boolean {
  const who = norm(sender);
  return !!who && (read()[norm(account)] ?? []).includes(who);
}

export function allowRemoteImagesFrom(account: string, sender: string): void {
  const a = norm(account), who = norm(sender);
  if (!a || !who) return;
  const store = read();
  const list = store[a] ?? [];
  if (list.includes(who)) return;
  store[a] = [...list, who].slice(-500);
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage full or unavailable: the choice then only lasts for this view */ }
}
