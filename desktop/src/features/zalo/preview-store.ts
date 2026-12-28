// Image previews received in a session are kept in IndexedDB so a restarted app still renders them.
// Only validated image and voice data URLs are stored; remote URLs never are.
const DB_NAME = 'lumina-zalo-previews';
const STORE = 'previews';
const MAX_ITEMS = 200;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('at', 'at');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

export async function savePreview(key: string, image: string): Promise<void> {
  try {
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.put({ key, image, at: Date.now() });
    const count = store.count();
    count.onsuccess = () => {
      let extra = count.result - MAX_ITEMS;
      if (extra <= 0) return;
      const cursor = store.index('at').openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (item && extra-- > 0) {
          item.delete();
          item.continue();
        }
      };
    };
    await done(tx);
    db.close();
  } catch {
    /* Previews are a convenience; ignore storage failures. */
  }
}

export async function loadPreviews(keys: string[]): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  if (!keys.length) return found;
  try {
    const db = await open();
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    for (const key of keys) {
      const request = store.get(key);
      request.onsuccess = () => {
        const image = request.result?.image;
        if (typeof image === 'string' && /^data:(image\/(png|gif|jpeg|webp)|audio\/mp4);base64,/.test(image))
          found[key] = image;
      };
    }
    await done(tx);
    db.close();
  } catch {
    /* Missing previews just fall back to the placeholder. */
  }
  return found;
}

export async function deletePreviews(keys: string[]): Promise<void> {
  if (!keys.length) return;
  try {
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const key of keys) store.delete(key);
    await done(tx);
    db.close();
  } catch {
    /* Ignore. */
  }
}

export async function clearPreviews(): Promise<void> {
  try {
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await done(tx);
    db.close();
  } catch {
    /* Ignore. */
  }
}
