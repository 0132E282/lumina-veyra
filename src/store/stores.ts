import { createAction } from '@reduxjs/toolkit';
import { call, takeEvery } from 'redux-saga/effects';

// Reducer thường (không immer, không đóng băng) để các module cũ vẫn đọc/ghi dữ liệu như trước.
export const storeSet = createAction<{ name: string; value: unknown }>('stores/set');
// Nạp giá trị ban đầu khi module tạo kho: không chạy saga lưu (dữ liệu vừa đọc từ nơi lưu).
export const storeInit = createAction<{ name: string; value: unknown }>('stores/init');
export function storesReducer(state: Record<string, unknown> = {}, action: { type: string; payload?: unknown }) {
  if (
    !storeSet.match(action as ReturnType<typeof storeSet>) &&
    !storeInit.match(action as ReturnType<typeof storeInit>)
  )
    return state;
  const { name, value } = (action as ReturnType<typeof storeSet>).payload;
  return { ...state, [name]: value };
}

// Tác dụng phụ (ghi localStorage, gọi IPC...) của từng store, đăng ký qua createStore({ persist }).
export const persisters = new Map<string, (value: never) => void>();
export function* watchStores() {
  yield takeEvery(storeSet.type, function* ({ payload }: ReturnType<typeof storeSet>) {
    const persist = persisters.get(payload.name) as ((value: unknown) => void) | undefined;
    if (persist) yield call(persist, payload.value);
  });
}
