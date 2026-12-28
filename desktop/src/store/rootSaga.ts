import { all, fork } from 'redux-saga/effects';
import { watchStores } from './stores.ts';

export function* rootSaga() {
  yield all([fork(watchStores)]);
}
