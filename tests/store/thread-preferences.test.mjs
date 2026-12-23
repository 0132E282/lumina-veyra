import test from 'node:test';
import assert from 'node:assert/strict';
import { isUnreadThread, threadPrefId } from '../../src/features/inbox/channel.ts';

test('A local read only covers messages up to the time of the action', () => {
  const thread = Object.freeze({ accountId: 'a', id: '1', unread: true, timestamp: 10 });
  const pref = { readAt: 10, unread: false };
  assert.equal(isUnreadThread(thread, pref), false);
  assert.equal(isUnreadThread({ ...thread, timestamp: 11 }, pref), true);
  assert.equal(isUnreadThread(thread, undefined), true);
  assert.equal(isUnreadThread({ ...thread, unread: false }, { unread: true }), true);
});

test('Personal account aliases do not merge local state between identities or channels', () => {
  const thread = { accountId: 'personal', id: 'same' };
  const keys = ['messenger:personal:1', 'messenger:personal:2', 'linkedin:1']
    .map(localAccount => threadPrefId({ ...thread, localAccount }));
  assert.equal(new Set(keys).size, 3);
  assert.equal(threadPrefId({ accountId: 'page', id: 'same' }), 'page|same');
});
