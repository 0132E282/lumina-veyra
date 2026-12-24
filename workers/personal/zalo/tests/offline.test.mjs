import test from 'node:test';
import assert from 'node:assert/strict';
import { qrImageDataUrl } from '../dist/adapter.js';
import { startConnection } from '../protocol.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
test('QR image normalizes raw zca-js base64 and accepts a data URL', () => {
  assert.equal(qrImageDataUrl('aGVsbG8='), 'data:image/png;base64,aGVsbG8=');
  assert.equal(qrImageDataUrl('data:image/png;base64,aGVsbG8='), 'data:image/png;base64,aGVsbG8=');
  assert.throws(() => qrImageDataUrl('not an image!'));
});
test('deadline continues after QR and cancels pending login', async () => {
  const events = [];
  let disconnected = false;
  const fake = {
    connect: (onEvent) => {
      onEvent({ kind: 'qr', image: 'image' });
      return new Promise(() => {});
    },
    disconnect: () => {
      disconnected = true;
    },
  };
  const before = Date.now();
  await new Promise((resolve) =>
    startConnection(
      fake,
      (e) => events.push(e),
      (e) => {
        events.push(e);
        resolve();
      },
      15,
    ),
  );
  assert.ok(events[0].deadline >= before + 15);
  assert.equal(events[1].kind, 'qr');
  assert.equal(events[2].code, 'timeout');
  assert.equal(disconnected, true);
});
test('successful login cancels the deadline without ending the connection', async () => {
  const events = [];
  const fake = {
    connect: () => Promise.resolve(),
    disconnect: () => assert.fail('connected session must not time out'),
  };
  startConnection(
    fake,
    (e) => events.push(e),
    () => assert.fail('should not terminate'),
    10,
  );
  await wait(30);
  assert.deepEqual(
    events.map((e) => e.type),
    ['login', 'connected'],
  );
});
test('provider expiry ends attempt before deadline', async () => {
  const events = [];
  let disconnected = false;
  const fake = {
    connect: (callback) => {
      callback({ kind: 'expired' });
      return new Promise(() => {});
    },
    disconnect: () => {
      disconnected = true;
    },
  };
  startConnection(
    fake,
    (e) => events.push(e),
    (e) => events.push(e),
    100,
  );
  assert.equal(disconnected, true);
  assert.match(events[1].message, /hết hạn/);
});
test('cancel prevents deadline from firing', async () => {
  const fake = { connect: () => new Promise(() => {}), disconnect: () => assert.fail('already cancelled') };
  const cancel = startConnection(
    fake,
    () => {},
    () => assert.fail('should not terminate'),
    10,
  );
  cancel();
  await wait(30);
});

test('file adapter passes buffer metadata and requires a provider acknowledgement', async () => {
  const { ZaloAdapter } = await import('../dist/adapter.js');
  const adapter = new ZaloAdapter();
  let request;
  adapter.api = {
    sendMessage: async (...args) => {
      request = args;
      return { attachment: [{ msgId: 12 }] };
    },
  };
  await adapter.sendFile('123', false, 'note.txt', Buffer.from('hello'));
  assert.equal(request[0].attachments.filename, 'note.txt');
  assert.equal(request[0].attachments.metadata.totalSize, 5);
  assert.equal(request[0].attachments.data.toString(), 'hello');
  adapter.api.sendMessage = async () => ({ attachment: [] });
  await assert.rejects(() => adapter.sendFile('123', false, 'note.txt', Buffer.from('hello')), /unknown/i);
});

test('own profile is scoped to matching identity and excludes secrets', async () => {
  const { ownProfile } = await import('../dist/adapter.js');
  const api = {
    fetchAccountInfo: async () => ({
      profile: {
        userId: '123',
        displayName: '  Tài khoản A  ',
        zaloName: 'fallback',
        status: 'Hello',
        avatar: 'https://example.invalid/private',
        token: 'sensitive',
      },
    }),
  };
  const result = await ownProfile(api, '123');
  assert.deepEqual(result, {
    name: 'Tài khoản A',
    displayName: 'Tài khoản A',
    zaloName: 'fallback',
    statusText: 'Hello',
    avatarUrl: 'https://example.invalid/private',
  });
  await assert.rejects(() => ownProfile(api, '999'), /mismatch/i);
  assert.equal(
    (await ownProfile({ fetchAccountInfo: async () => ({ profile: { userId: '123', status: null } }) }, '123'))
      .statusText,
    null,
  );
  assert.equal(
    (await ownProfile({ fetchAccountInfo: async () => ({ profile: { userId: '123', status: '' } }) }, '123'))
      .statusText,
    '',
  );
  assert.deepEqual(
    await ownProfile(
      { fetchAccountInfo: async () => ({ profile: { userId: '123', displayName: '', zaloName: '' } }) },
      '123',
    ),
    {
      name: null,
      displayName: '',
      zaloName: '',
      avatarUrl: null,
    },
  );
});

test('profile is emitted only after connected even if it arrives first', async () => {
  const events = [];
  const fake = {
    connect: (_event, _message, _disconnected, profile) => {
      profile({ name: 'A', avatarUrl: null });
      return Promise.resolve();
    },
    disconnect() {},
  };
  startConnection(
    fake,
    (e) => events.push(e),
    () => assert.fail('should not terminate'),
    100,
  );
  await Promise.resolve();
  assert.deepEqual(
    events.map((e) => e.type),
    ['login', 'connected', 'profile'],
  );
});

test('group sync preserves discovered IDs on timeout and permits retry', async () => {
  const events = [];
  let calls = 0;
  const fake = {
    connect: () => Promise.resolve('123'),
    disconnect() {},
    listGroups: (progress) => {
      calls += 1;
      if (calls === 1) {
        progress({ groups: [{ id: '99', name: null }], partial: true });
        return new Promise(() => {});
      }
      return Promise.resolve({ groups: [{ id: '99', name: 'Nhóm' }], partial: false });
    },
  };
  const session = startConnection(
    fake,
    (e) => events.push(e),
    () => assert.fail('login should not fail'),
    1000,
    10,
  );
  await wait(25);
  assert.ok(
    events.some(
      (event) => event.type === 'groups' && event.groups[0].id === '99' && event.partial && event.complete === false,
    ),
  );
  assert.ok(events.some((event) => event.type === 'groups_error' && event.code === 'group_timeout'));
  session.syncGroups();
  await wait(5);
  assert.ok(
    events.some(
      (event) =>
        event.type === 'groups' && event.groups[0].name === 'Nhóm' && !event.partial && event.complete === true,
    ),
  );
  session();
});
