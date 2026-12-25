import test from 'node:test';
import assert from 'node:assert/strict';
import { readOnlyValue, threadReadOnlyValue } from '../src/features/inbox/read-only.ts';

test('AI read-only account and conversation checks fail closed when storage is unavailable', () => {
  const unavailable = { getItem() { throw new Error('storage unavailable'); } };
  assert.equal(readOnlyValue(unavailable, 'zalo:123'), true);
  assert.equal(threadReadOnlyValue(unavailable, '["zalo:123","user:456"]'), true);
});

test('AI read-only settings remain scoped to their own account and conversation', () => {
  const values = new Map([
    ['lumina.account.readonly.v1.zalo:123', '0'],
    ['lumina.thread.readonly.v1.one', '1'],
  ]);
  const store = { getItem: (key) => values.get(key) ?? null };
  assert.equal(readOnlyValue(store, 'zalo:123'), false);
  assert.equal(readOnlyValue(store, 'zalo:456'), true);
  assert.equal(threadReadOnlyValue(store, 'one'), true);
  assert.equal(threadReadOnlyValue(store, 'two'), false);
});

test('effective AI reply restrictions keep account and conversation limits separate', async () => {
  const { aiReplyRestrictions } = await import('../src/features/inbox/ai-policy.ts');
  assert.deepEqual(aiReplyRestrictions(true, false, false), []);
  assert.deepEqual(aiReplyRestrictions(true, true, false), ['account-read-only']);
  assert.deepEqual(aiReplyRestrictions(true, false, true), ['thread-read-only']);
  assert.deepEqual(aiReplyRestrictions(false, true, true), ['account-permission', 'account-read-only', 'thread-read-only']);
});
