import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionQueue } from '../../../../src/features/zalo/session-queue.mjs';

test('close while starting prevents stale start and serializes the next retry', async () => {
  const queue = createSessionQueue();
  const calls = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = queue.next();
  queue.enqueue(async () => {
    calls.push('stop-old');
    await gate;
    if (queue.current(first)) calls.push('start-old');
  });
  const close = queue.next();
  queue.enqueue(async () => {
    calls.push('stop-close');
    if (queue.current(close)) calls.push('closed');
  });
  const retry = queue.next();
  const done = queue.enqueue(async () => {
    calls.push('stop-retry');
    if (queue.current(retry)) calls.push('start-retry');
  });
  release();
  await done;
  assert.deepEqual(calls, ['stop-old', 'stop-close', 'stop-retry', 'start-retry']);
});
