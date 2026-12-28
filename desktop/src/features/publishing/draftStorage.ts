import { newDraft, type Draft } from '@/features/publishing/draft';

// Bản nháp là dữ liệu riêng của Lumina, lưu trên máy bằng IndexedDB để giữ được cả tệp ảnh và video.
const STORE = 'drafts';
const KEY = 'all';

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('lumina.publishing', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

/** null khi chưa từng lưu. */
export async function loadDrafts(): Promise<Draft[] | null> {
  const stored = await withStore<unknown>('readonly', (store) => store.get(KEY));
  return Array.isArray(stored) ? stored.map((draft: Draft) => ({ ...newDraft(), ...draft })) : null;
}

export const saveDrafts = (drafts: Draft[]) => withStore('readwrite', (store) => store.put(drafts, KEY));
