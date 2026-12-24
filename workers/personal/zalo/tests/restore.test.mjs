import test from 'node:test';
import assert from 'node:assert/strict';
import { ZaloAdapter } from '../dist/adapter.js';
import { startConnection } from '../protocol.mjs';
import { forgetThenStop } from '../../../../src/features/zalo/disconnect.mjs';

test('restore uses private credentials and emits connected for matching account', async () => {
  const credentials = { cookie: [{ key: 'dummy', value: 'dummy' }], imei: 'dummy', userAgent: 'dummy' };
  const events = [];
  const fake = {
    restore: async (secret, id) => {
      assert.equal(secret, credentials);
      assert.equal(id, '123');
      return { accountId: id, credentials: null };
    },
    disconnect() {},
  };
  startConnection(
    fake,
    (e) => events.push(e),
    () => assert.fail('unexpected failure'),
    1000,
    1000,
    { credentials, accountId: '123' },
  );
  await Promise.resolve();
  assert.equal(events[0].kind, 'restoring');
  assert.deepEqual(events[1], { type: 'connected', accountId: '123', credentials: null });
});
test('account mismatch is rejected before registering a listener', () => {
  const adapter = new ZaloAdapter();
  let started = false;
  const fake = {
    getOwnId: () => '999',
    listener: {
      on() {
        started = true;
      },
      start() {
        started = true;
      },
    },
  };
  assert.throws(
    () =>
      adapter.attach(
        fake,
        0,
        () => {},
        () => {},
        () => {},
        () => {},
        '123',
      ),
    /mismatch/i,
  );
  assert.equal(started, false);
});
test('vault error still stops worker and remains visible', async () => {
  const calls = [];
  const result = await forgetThenStop(
    async () => {
      calls.push('forget');
      throw new Error('vault locked');
    },
    async () => {
      calls.push('stop');
    },
  );
  assert.deepEqual(calls, ['forget', 'stop']);
  assert.match(result.vaultError.message, /vault locked/);
  assert.equal(result.stopError, null);
});
