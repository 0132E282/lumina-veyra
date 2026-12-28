import { configureStore } from '@reduxjs/toolkit';
import createSagaMiddleware from 'redux-saga';
import { rootSaga } from './rootSaga.ts';
import { storesReducer } from './stores.ts';

// Kho trạng thái chung (Redux Toolkit + Saga). Mỗi module tạo kho riêng bằng createStore; saga mới thêm vào rootSaga.
const sagaMiddleware = createSagaMiddleware();

export const store = configureStore({
  reducer: { stores: storesReducer },
  // Dữ liệu trong `stores` có Map/Set/hàm và được sửa theo kiểu cũ nên không kiểm tra bất biến/tuần tự hóa.
  middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }).concat(sagaMiddleware),
});
sagaMiddleware.run(rootSaga);
/** Runs a saga that belongs to one feature (its polling, its side effects) next to the root saga. */
export const runSaga = sagaMiddleware.run.bind(sagaMiddleware);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
