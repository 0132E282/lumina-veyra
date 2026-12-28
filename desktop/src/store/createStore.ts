import { useSelector } from 'react-redux';
import { store } from './index.ts';
import { persisters, storeInit, storeSet } from './stores.ts';

/**
 * Kho trạng thái của một module, nằm trong Redux (`state.stores[name]`).
 * `persist` là tác dụng phụ chạy trong saga mỗi khi giá trị đổi (ghi localStorage, gọi IPC...).
 * Giữ API quen thuộc: get / set / patch / subscribe / use.
 */
export type StoreOptions<T> = { persist?: (value: T) => void };

export function createStore<T>(name: string, initial: T, options: StoreOptions<T> = {}) {
  if (options.persist) persisters.set(name, options.persist as (value: never) => void);
  store.dispatch(storeInit({ name, value: initial }));
  const get = () => (store.getState().stores as Record<string, unknown>)[name] as T;
  return {
    get,
    set: (next: T) => {
      store.dispatch(storeSet({ name, value: next }));
    },
    /** Gộp patch vào giá trị hiện tại (chỉ cho kiểu object). */
    patch: (changes: Partial<T>) => {
      store.dispatch(storeSet({ name, value: { ...get(), ...changes } }));
    },
    subscribe: (listener: () => void) => store.subscribe(listener),
    use: () => useSelector(get),
  };
}
