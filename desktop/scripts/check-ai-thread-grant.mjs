import test from 'node:test';
import assert from 'node:assert/strict';
import { exactThreadScope, supportedZaloThread, threadGrant, zaloPermissionThread, zaloThreadDenials, zaloThreadGrants } from '../src/features/inbox/ai-thread-grant.ts';
const scope = (account, thread) => JSON.stringify([account, thread]);
const key = scope('zalo:111', 'user:222');
const key2 = scope('zalo:111', 'group:222');
const key3 = scope('zalo:333', 'user:222');
const storeFor = (values) => ({ getItem: (key) => values.get(key) ?? null });
test('only explicitly saved auto settings enable an exact conversation', () => {
  const values = new Map();
  const store = storeFor(values);
  const permission = { model: 'test', auto: true, inherited: false };
  values.set('veyra.chat.ai.v1.' + key, JSON.stringify(permission));
  assert.equal(threadGrant(store, key), false, 'legacy account-dependent write is not a scoped grant');
  permission.confirmedThread = false;
  values.set('veyra.chat.ai.v1.' + key, JSON.stringify(permission));
  assert.equal(threadGrant(store, key), false, 'explicit revocation is not migrated');
  permission.confirmedThread = true;
  values.set('veyra.chat.ai.v1.' + key, JSON.stringify(permission));
  assert.equal(threadGrant(store, key), true);
  assert.equal(threadGrant(store, key2), false);
  assert.equal(threadGrant(store, key3), false);
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => true), [{ account: '111', threadId: '222', group: false }]);
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => false), [], 'unavailable model must not grant native write');
  values.set('lumina.thread.readonly.v1.' + key, '1');
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => true), []);
  values.delete('lumina.thread.readonly.v1.' + key);
  values.set('veyra.chat.ai.v1.' + key, JSON.stringify({ ...permission, auto: false }));
  assert.equal(threadGrant(store, key), false);
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => true), []);
});
test('invalid scope, malformed storage and unavailable storage fail closed', () => {
  const unavailable = { getItem() { throw Error('unavailable'); } };
  assert.equal(threadGrant(unavailable, key), false);
  assert.deepEqual(zaloThreadGrants(['veyra.chat.ai.v1.' + key], unavailable, () => true), []);
  assert.equal(threadGrant(storeFor(new Map()), 'invalid'), false);
});

test('missing, mismatched and cross-account scopes fail closed', () => {
  assert.equal(exactThreadScope('zalo:111', 'user:222', key), true);
  assert.equal(exactThreadScope('zalo:333', 'user:222', key), false);
  assert.equal(exactThreadScope('zalo:111', '', key), false);
  assert.equal(exactThreadScope('zalo:111', 'user:333', key), false);
  assert.equal(supportedZaloThread('zalo:111', 'user:222', key), true);
  assert.equal(supportedZaloThread('messenger:111', 'user:222', scope('messenger:111', 'user:222')), false);
});

test('denials override account default but not unrelated conversations', () => {
  const values = new Map();
  const store = storeFor(values);
  const config = 'veyra.chat.ai.v1.';
  values.set(config + key, JSON.stringify({ model: 'test', auto: false, inherited: false }));
  values.set(config + key2, JSON.stringify({ inherited: true }));
  values.set(config + key3, JSON.stringify({ model: 'test', auto: true, confirmedThread: true }));
  assert.deepEqual(zaloThreadDenials([...values.keys()], store, () => true), [{account:'111',threadId:'222',group:false}]);
  values.set('lumina.thread.readonly.v1.' + key2, '1');
  assert.deepEqual(zaloThreadDenials([...values.keys()], store, () => true), [{account:'111',threadId:'222',group:false},{account:'111',threadId:'222',group:true}]);
  assert.deepEqual(zaloThreadDenials([...values.keys()], store, () => false).map(x => x.account).sort(), ['111','111','333'], 'unknown explicit model is denied even with account-wide permission');
  values.set(config + key3, '{invalid');
  assert.deepEqual(zaloThreadDenials([...values.keys()], store, () => true).map(x => x.account).sort(), ['111','111','333']);
});

test('account-authorized explicitly enabled thread works with default-off account', () => {
  const values = new Map([['veyra.chat.ai.v1.' + key, JSON.stringify({model:'test',auto:true,inherited:false,confirmedThread:false})]]);
  const store = storeFor(values);
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => true), []);
  assert.deepEqual(zaloThreadGrants([...values.keys()], store, () => true, id => id === '111'), [{account:'111',threadId:'222',group:false}]);
});

test('background account list keys do not alter the provider thread scope', () => {
  assert.equal(zaloPermissionThread({accountId:'444',group:true,threadId:'222'}), 'group:222');
  assert.equal(zaloPermissionThread({accountId:'111',group:false,threadId:'222'}), 'user:222');
  assert.equal(zaloPermissionThread({group:true,threadId:'not-an-id'}), undefined);
});

test('legacy saved write remains account-dependent until scoped write is saved', () => {
  const values = new Map(); const store = storeFor(values); const config = 'veyra.chat.ai.v1.' + key;
  values.set(config, JSON.stringify({model:'test',auto:true}));
  assert.equal(threadGrant(store,key), false);
  assert.deepEqual(zaloThreadGrants([...values.keys()],store,()=>true), []);
  assert.deepEqual(zaloThreadGrants([...values.keys()],store,()=>true,id=>id==='111'), [{account:'111',threadId:'222',group:false}]);
  for (const value of [{model:'test',auto:true,inherited:true},{model:'test',auto:true,paused:true},{model:'test',auto:true,confirmedThread:false},{model:'test',auto:false},{auto:true}]) {
    values.set(config,JSON.stringify(value)); assert.equal(threadGrant(store,key),false);
  }
});
