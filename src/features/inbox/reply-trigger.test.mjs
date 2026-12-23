import assert from 'node:assert/strict';
import test from 'node:test';
import { hasNewIncoming } from './reply-trigger.ts';

const now = 1760000000000;
const first = { id: '1', self: true, text: 'Hello', timestamp: String(now) };
const next = { id: '2', self: false, text: 'Hi', timestamp: String(now / 1000) };

test('Only new incoming text appended to the open thread triggers AI', () => {
  assert.ok(hasNewIncoming(first, [first, next], now));
  assert.ok(hasNewIncoming(first, [first, next, { ...next, id: '3' }], now));
  assert.equal(hasNewIncoming(undefined, [first, next], now), false);
  assert.equal(hasNewIncoming(next, [first, next], now), false);
  assert.equal(hasNewIncoming(first, [next], now), false);
  assert.equal(hasNewIncoming(first, [first, next], now + 120000), false);
  for (const patch of [{ self: true }, { kind: 'file' }, { unsupported: true }, { text: ' ' }]) {
    assert.equal(hasNewIncoming(first, [first, { ...next, ...patch }], now), false);
  }
});
