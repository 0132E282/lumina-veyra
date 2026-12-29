import { useEffect, useState } from 'react';
export { matchesWords } from '@/features/chat/ai-commands';

export type SavedMedia = { id: string; account: string; file: File; words: string; gif: boolean };
let database: Promise<IDBDatabase> | null = null;
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lumina-chat-media', 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore('items', { keyPath: 'id' }).createIndex('account', 'account');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

// Only explicit saves are persisted. The platform's media and messages stay unchanged.
export async function storeMedia(item: SavedMedia, remove = false) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const items = tx.objectStore('items');
    if (remove) items.delete(item.id);
    else items.put(item);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  window.dispatchEvent(new CustomEvent('lumina-media', { detail: item.account }));
}

export function useLibrary(account?: string) {
  const [items, setItems] = useState<SavedMedia[]>([]);
  useEffect(() => {
    if (!account) return;
    let active = true;
    function read() {
      void open()
        .then((db) => {
          const req = db.transaction('items').objectStore('items').index('account').getAll(account);
          req.onsuccess = () => {
            if (active) setItems(req.result);
          };
        })
        .catch(() => {});
    }
    const refresh = (event: Event) => {
      if ((event as CustomEvent).detail === account) read();
    };
    read();
    window.addEventListener('lumina-media', refresh);
    return () => {
      active = false;
      window.removeEventListener('lumina-media', refresh);
    };
  }, [account]);
  return items.filter((item) => item.account === account);
}

export async function importMedia(source: File | string, gif: boolean): Promise<File> {
  const file = typeof source === 'string' ? imageFromDataUrl(source) : source;
  if (
    file.size > 1048576 ||
    !file.size ||
    !(gif ? file.type === 'image/gif' : /^image\/(png|jpeg|webp)$/.test(file.type))
  )
    throw Error();
  const bitmap = await createImageBitmap(file);
  try {
    if (gif) return await gifFile(file);
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!png) throw Error();
    return new File([png], 'sticker.png', { type: 'image/png' });
  } finally {
    bitmap.close();
  }
}

function imageFromDataUrl(source: string) {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/.exec(source);
  if (!match) throw Error();
  const data = Uint8Array.from(atob(match[2]!), (character) => character.charCodeAt(0));
  return new File([data], 'chat.' + match[1], { type: 'image/' + match[1] });
}

async function gifFile(file: File) {
  if (!/^GIF8[79]a/.test(await file.slice(0, 6).text())) throw Error();
  return new File([file], 'lumina.gif', { type: 'image/gif' });
}
