import test from 'node:test';
import assert from 'node:assert/strict';
import { ZaloAdapter } from '../dist/adapter.js';
import { mergeMessages } from '../../../../src/features/zalo/merge-messages.mjs';

test('group list uses real membership and preserves fallback when metadata fails', async () => {
  const adapter = new ZaloAdapter();
  adapter.api = {
    getAllGroups: async () => ({ version: '1', gridVerMap: { 123: 'v', 456: 'v' } }),
    getGroupInfo: async () => ({ gridInfoMap: { 123: { name: 'Nhóm A' } } }),
  };
  const result = await adapter.listGroups();
  assert.deepEqual(result.groups, [
    { id: '123', name: 'Nhóm A' },
    { id: '456', name: null },
  ]);
  assert.equal(result.partial, true);
});
test('history maps group text and marks unsupported content', async () => {
  const adapter = new ZaloAdapter();
  adapter.api = {
    getCloudMessage: async () => ({
      groupMsgs: [
        { data: { msgId: '11', content: 'Xin chào', dName: 'An', ts: '100' }, isSelf: false },
        { data: { msgId: '12', content: { href: 'private' } }, isSelf: false },
      ],
    }),
  };
  assert.deepEqual(await adapter.groupHistory('123'), [
    { id: '11', threadId: '123', group: true, text: 'Xin chào', sender: 'An', timestamp: '100', self: false },
    {
      id: '12',
      threadId: '123',
      group: true,
      unsupported: true,
      text: '[Nội dung Zalo chưa được hỗ trợ]',
      sender: '',
      timestamp: '',
      self: false,
    },
  ]);
  await assert.rejects(() => adapter.groupHistory('../bad'));
});
test('merge deduplicates by group, thread and provider id and sorts history', () => {
  const live = { id: '2', threadId: '123', group: true, text: 'new', timestamp: '200' };
  const old = { id: '1', threadId: '123', group: true, text: 'old', timestamp: '100' };
  const other = { ...old, threadId: '456' };
  assert.deepEqual(
    mergeMessages([live], [old, live, other]).map((m) => `${m.threadId}:${m.id}`),
    ['123:1', '456:1', '123:2'],
  );
});

test('bounded cache retains the selected group even when its history is older', () => {
  const msg = (threadId, id, timestamp) => ({ threadId, group: true, id, text: id, timestamp });
  const old = [msg('1', 'old1', '1'), msg('1', 'old2', '2')];
  const recent = [msg('2', 'new1', '100'), msg('2', 'new2', '200'), msg('2', 'new3', '300')];
  assert.deepEqual(
    mergeMessages(recent, old, 'group:1', 3).map((m) => m.id),
    ['old1', 'old2', 'new3'],
  );
  assert.equal(mergeMessages(recent, old, 'group:1', 2).length, 2);
});

test('group IDs are exposed before slow name lookup and remain partial', async () => {
  const adapter = new ZaloAdapter();
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  adapter.api = {
    getAllGroups: async () => ({ version: '1', gridVerMap: { 123: '1', 456: '2' } }),
    getGroupInfo: async () => {
      await blocked;
      return { gridInfoMap: { 123: { name: 'A' }, 456: { name: 'B' } } };
    },
  };
  const progress = [];
  const pending = adapter.listGroups((result) => progress.push(result));
  await Promise.resolve();
  assert.deepEqual(progress, [
    {
      groups: [
        { id: '123', name: null },
        { id: '456', name: null },
      ],
      partial: true,
    },
  ]);
  release();
  assert.deepEqual(await pending, {
    groups: [
      { id: '123', name: 'A' },
      { id: '456', name: 'B' },
    ],
    partial: false,
  });
});
test('reference array response is kept partial, invalid IDs never become threads', async () => {
  const adapter = new ZaloAdapter();
  adapter.api = {
    getAllGroups: async () => [
      { groupId: '123', name: 'Nhóm A' },
      { id: '456', name: 'Nhóm B' },
      { id: '../bad', name: 'invalid' },
    ],
  };
  assert.deepEqual(await adapter.listGroups(), {
    groups: [
      { id: '123', name: 'Nhóm A' },
      { id: '456', name: 'Nhóm B' },
    ],
    partial: true,
  });
  adapter.api.getAllGroups = async () => ({ gridVerMap: ['not-an-id'] });
  await assert.rejects(() => adapter.listGroups(), /Unexpected/);
});

test('empty and malformed group lists cannot replace saved groups', async () => {
  const adapter = new ZaloAdapter();
  adapter.api = { getAllGroups: async () => ({ version: '1', gridVerMap: {} }) };
  assert.deepEqual(await adapter.listGroups(), { groups: [], partial: true, empty: true });
  adapter.api.getAllGroups = async () => ({ gridVerMap: {} });
  await assert.rejects(() => adapter.listGroups(), { code: 'group_response_invalid' });
  adapter.api.getAllGroups = async () => ({ version: '1', gridVerMap: { invalid: '1' } });
  await assert.rejects(() => adapter.listGroups(), { code: 'group_response_invalid' });
  adapter.api.getAllGroups = async () => {
    throw new Error('private');
  };
  await assert.rejects(() => adapter.listGroups(), { code: 'group_request_failed', message: 'Group request failed' });
});

test('late group snapshot preserves group verified by live message during sync', async () => {
  const { mergeGroupSnapshot } = await import('../../../../src/features/zalo/merge-groups.mjs');
  const result = mergeGroupSnapshot([{ id: '10', name: 'Known' }], ['20'], [{ id: '10', name: null }]);
  assert.deepEqual(result, { groups: [{ id: '10', name: 'Known' }], verifiedGroups: ['20', '10'] });
});

test('live messages retain self and use truthful placeholders without remote URLs', async () => {
  const { normalizeMessage, ZALO_OPTIONS } = await import('../dist/adapter.js');
  assert.equal(ZALO_OPTIONS.selfListen, true);
  const base = {
    type: 0,
    threadId: '123',
    isSelf: true,
    data: { msgId: '991', uidFrom: '456', dName: 'Me', ts: '100', msgType: 'chat.text', content: 'Hello' },
  };
  assert.deepEqual(normalizeMessage(base), {
    threadId: '123',
    group: false,
    id: '991',
    sender: 'Me',
    senderId: '456',
    text: 'Hello',
    timestamp: '100',
    self: true,
  });
  const sticker = normalizeMessage({
    ...base,
    isSelf: false,
    data: { ...base.data, msgId: '992', msgType: 'chat.sticker', content: { href: 'https://private.invalid/secret' } },
  });
  assert.equal(sticker.text, '[Nhãn dán]');
  assert.ok(!JSON.stringify(sticker).includes('private.invalid'));
  assert.equal(normalizeMessage({ ...base, data: { ...base.data, msgId: '0' } }), null);
  const file = normalizeMessage({
    ...base,
    isSelf: false,
    data: {
      ...base.data,
      msgId: '993',
      msgType: 'share.file',
      content: { title: 'doc.pdf', href: 'https://f1.zdn.vn/doc', params: '{"fileSize":"2048"}' },
    },
  });
  assert.equal(file.text, 'doc.pdf');
  assert.equal(file.kind, 'file');
  assert.equal(file.unsupported, undefined);
  assert.equal(file.attachment.size, 2048);
});

test('placeholder preserves acknowledged attachment, real text does not', () => {
  const base = { id: '5', threadId: '123', group: false, text: 'file.pdf', timestamp: '1', kind: 'file' };
  const placeholder = { ...base, kind: undefined, text: '[Tệp Zalo chưa được hỗ trợ]', unsupported: true };
  assert.equal(mergeMessages([base], [placeholder])[0].text, 'file.pdf');
  const real = { ...base, kind: undefined, text: 'real text' };
  assert.equal(mergeMessages([base], [real])[0].text, 'real text');
  assert.equal(mergeMessages([base], [real])[0].kind, undefined);
});

test('group profile uses verified group ID and group avatar from batched info', async () => {
  const adapter = new ZaloAdapter();
  adapter.api = {
    getAllGroups: async () => ({ version: '1', gridVerMap: { 123: '1' } }),
    getGroupInfo: async () => ({
      gridInfoMap: { 123: { name: 'Group', fullAvt: 'https://avatar.zadn.vn/group.png' } },
    }),
  };
  const profiles = [];
  await adapter.listGroups(
    () => {},
    () => true,
    (items) => profiles.push(...items),
  );
  assert.deepEqual(profiles, [
    { id: '123', group: true, name: 'Group', avatarUrl: 'https://avatar.zadn.vn/group.png' },
  ]);
});

test('direct profile requests are batched, scoped to requested peer and deduplicated', async () => {
  const adapter = new ZaloAdapter();
  const handlers = {};
  const calls = [];
  const api = {
    getOwnId: () => '999',
    fetchAccountInfo: async () => ({ profile: { userId: '999' } }),
    listener: {
      on: (name, cb) => {
        handlers[name] = cb;
      },
      start() {},
      stop() {},
    },
    getUserInfo: async (ids) => {
      calls.push(ids);
      return {
        changed_profiles: {
          123: { userId: '123', displayName: 'An', avatar: 'https://avatar.zadn.vn/a.png' },
          456: { userId: 'wrong', displayName: 'Wrong' },
        },
      };
    },
  };
  const received = [];
  adapter.attach(
    api,
    0,
    () => {},
    () => {},
    () => {},
    (items) => received.push(...items),
  );
  const message = (id, peer) => ({
    type: 0,
    threadId: peer,
    isSelf: false,
    data: { msgId: id, uidFrom: peer, dName: 'Sender', ts: '1', msgType: 'chat.text', content: 'Hi' },
  });
  handlers.message(message('1', '123'));
  handlers.message(message('2', '456'));
  handlers.message(message('3', '123'));
  await new Promise((resolve) => setTimeout(resolve, 190));
  assert.deepEqual(calls, [['123', '456']]);
  assert.deepEqual(received, [{ id: '123', group: false, name: 'An', avatarUrl: 'https://avatar.zadn.vn/a.png' }]);
  adapter.disconnect();
});

test('missing direct profile retries only after backoff and stops after success', async () => {
  const adapter = new ZaloAdapter();
  let now = 1;
  adapter.profileNow = () => now;
  const handlers = {};
  let calls = 0;
  const profiles = [];
  const api = {
    getOwnId: () => '999',
    fetchAccountInfo: async () => ({ profile: { userId: '999' } }),
    listener: {
      on: (name, cb) => {
        handlers[name] = cb;
      },
      start() {},
      stop() {},
    },
    getUserInfo: async () => {
      calls++;
      return calls === 1
        ? { changed_profiles: {} }
        : { changed_profiles: { 123: { userId: '123', displayName: 'An', avatar: 'https://avatar.zadn.vn/a.png' } } };
    },
  };
  adapter.attach(
    api,
    0,
    () => {},
    () => {},
    () => {},
    (items) => profiles.push(...items),
  );
  const message = {
    type: 0,
    threadId: '123',
    isSelf: false,
    data: { msgId: '1', uidFrom: '123', dName: 'An', ts: '1', msgType: 'chat.text', content: 'Hi' },
  };
  handlers.message(message);
  await new Promise((resolve) => setTimeout(resolve, 180));
  handlers.message(message);
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(calls, 1);
  now += 30001;
  handlers.message(message);
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(calls, 2);
  assert.equal(profiles[0].name, 'An');
  now += 60001;
  handlers.message(message);
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(calls, 2);
  adapter.disconnect();
});

test('cached direct verification accepts only matching active non-self identity', async () => {
  const adapter = new ZaloAdapter();
  const response = {
    changed_profiles: { 123: { userId: '123', isValid: 1, isBlocked: 0, displayName: 'An', avatar: '' } },
  };
  adapter.api = { getOwnId: () => '999', getUserInfo: async () => response };
  assert.deepEqual(await adapter.verifyDirect('123'), { id: '123', group: false, name: 'An', avatarUrl: '' });
  await assert.rejects(() => adapter.verifyDirect('999'));
  response.changed_profiles['123'].userId = '456';
  await assert.rejects(() => adapter.verifyDirect('123'));
  response.changed_profiles['123'].userId = '123';
  response.changed_profiles['123'].isValid = 0;
  await assert.rejects(() => adapter.verifyDirect('123'));
  response.changed_profiles['123'].isValid = 1;
  response.changed_profiles['123'].isBlocked = 1;
  await assert.rejects(() => adapter.verifyDirect('123'));
  delete response.changed_profiles['123'];
  await assert.rejects(() => adapter.verifyDirect('123'));
});

test('direct verification handles missing flags and provider-specific map keys without guessing', async () => {
  const adapter = new ZaloAdapter();
  let response = { changed_profiles: { '123_0': { userId: '123', displayName: 'An', avatar: '' } } };
  adapter.api = { getOwnId: () => '999', getUserInfo: async () => response };
  assert.equal((await adapter.verifyDirect('123')).id, '123');
  response = { changed_profiles: { '123_0': { userId: '456', displayName: 'Other' } } };
  await assert.rejects(() => adapter.verifyDirect('123'), { code: 'DIRECT_IDENTITY' });
  response = { changed_profiles: { a: { userId: '123' }, b: { userId: '123' } } };
  await assert.rejects(() => adapter.verifyDirect('123'), { code: 'DIRECT_IDENTITY' });
  response = { unchanged_profiles: { 123: {} } };
  await assert.rejects(() => adapter.verifyDirect('123'), { code: 'DIRECT_INCOMPLETE' });
  response = { changed_profiles: { 123: { userId: '123', isBlocked: 1 } } };
  await assert.rejects(() => adapter.verifyDirect('123'), { code: 'DIRECT_BLOCKED' });
});

test('receive photo and file metadata without guessing and omit old group attachment URLs', async () => {
  const { normalizeMessage } = await import('../dist/adapter.js');
  const base = {
    type: 0,
    threadId: '123',
    isSelf: false,
    data: {
      msgId: '77',
      uidFrom: '123',
      dName: 'An',
      ts: '100',
      msgType: 'chat.photo',
      content: { href: 'https://files.zadn.vn/a?token=secret', title: 'photo.jpg', size: 123 },
    },
  };
  const photo = normalizeMessage(base);
  assert.deepEqual(photo.attachment, {
    kind: 'image',
    url: 'https://files.zadn.vn/a?token=secret',
    filename: 'photo.jpg',
    size: 123,
  });
  const file = normalizeMessage({
    ...base,
    data: { ...base.data, msgType: 'share.file', content: { url: 'https://files.zadn.vn/f', name: '../sample.pdf' } },
  });
  assert.deepEqual(file.attachment, {
    kind: 'file',
    url: 'https://files.zadn.vn/f',
    filename: '..sample.pdf',
    size: null,
  });
  const history = normalizeMessage(base, '555');
  assert.equal(history.attachment, undefined);
  assert.equal(normalizeMessage({ ...base, data: { ...base.data, content: { href: 42 } } }).attachment, undefined);
});

test('plain text messages are quotable while non-text webchat payloads are not', async () => {
  const { ZaloAdapter } = await import('../dist/adapter.js');
  const adapter = new ZaloAdapter();
  const base = {
    type: 0,
    threadId: '123',
    isSelf: false,
    data: {
      msgId: '55',
      cliMsgId: '9',
      uidFrom: '123',
      dName: 'An',
      ts: '100',
      ttl: 0,
      msgType: 'webchat',
      content: 'xin chào',
    },
  };
  const normalized = { threadId: '123', group: false, id: '55' };
  assert.ok(adapter.rememberQuote(base, normalized));
  assert.equal(adapter.rememberQuote({ ...base, data: { ...base.data, content: { href: 'x' } } }, normalized), null);
});

test('Zalo reactions use the exact conversation and both message identifiers and support removal', async () => {
  const adapter = new ZaloAdapter();
  const calls = [],
    events = [],
    handlers = {};
  const api = {
    getOwnId: () => '999',
    fetchAccountInfo: async () => ({ profile: { userId: '999' } }),
    listener: {
      on: (name, cb) => {
        handlers[name] = cb;
      },
      start() {},
      stop() {},
    },
    addReaction: async (...args) => calls.push(args),
  };
  adapter.onReaction = (event) => events.push(event);
  adapter.attach(
    api,
    0,
    () => {},
    () => {},
    () => {},
    () => {},
  );
  const data = { msgId: '55', cliMsgId: '9', uidFrom: '123', ts: '100', ttl: 0, msgType: 'webchat', content: 'Hi' };
  adapter.rememberQuote({ data }, { threadId: '123', group: false, id: '55' });
  await assert.rejects(adapter.react('123', true, '55', '❤️'));
  await assert.rejects(adapter.react('12', false, '55', '❤️'));
  await assert.rejects(adapter.react('123', false, '55', 'unknown'));
  await adapter.react('123', false, '55', '❤️');
  await adapter.react('123', false, '55', '');
  assert.deepEqual(calls[0], ['/-heart', { threadId: '123', type: 0, data: { msgId: '55', cliMsgId: '9' } }]);
  assert.equal(calls[1][0], '');
  for (const rIcon of ['/-heart', ''])
    handlers.reaction({
      isSelf: false,
      isGroup: false,
      threadId: '123',
      data: { uidFrom: '123', content: { rIcon, rMsg: [{ gMsgID: 55 }] } },
    });
  assert.deepEqual(
    events.map((e) => [e.emoji, e.messageId, e.actor]),
    [
      ['❤️', '55', '123'],
      ['', '55', '123'],
    ],
  );
  adapter.disconnect();
});

test('group profile lookup uses sender IDs even when two senders share the same name', async () => {
  const adapter = new ZaloAdapter();
  const handlers = {},
    calls = [],
    profiles = [];
  const api = {
    getOwnId: () => '999',
    fetchAccountInfo: async () => ({ profile: { userId: '999' } }),
    listener: {
      on: (name, fn) => {
        handlers[name] = fn;
      },
      start() {},
      stop() {},
    },
    getUserInfo: async (ids) => {
      calls.push(ids);
      return {
        changed_profiles: {
          11: { userId: '11', displayName: 'An', gender: 0 },
          '22_0': { userId: '22', displayName: 'An', gender: 1 },
          33: { userId: '33', displayName: 'An', gender: null },
        },
      };
    },
  };
  adapter.attach(
    api,
    0,
    () => {},
    () => {},
    () => {},
    (items) => profiles.push(...items),
  );
  for (const uidFrom of ['11', '22', '33']) {
    handlers.message({
      type: 1,
      threadId: '777',
      isSelf: false,
      data: {
        msgId: uidFrom,
        uidFrom,
        dName: 'An',
        ts: '1',
        msgType: 'chat.text',
        content: 'Hi',
      },
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  adapter.disconnect();
  assert.deepEqual(calls, [['11', '22', '33']]);
  assert.deepEqual(
    profiles.map((p) => [p.id, p.gender]),
    [
      ['11', 'male'],
      ['22', 'female'],
      ['33', undefined],
    ],
  );
});

test('live stickers use validated Zalo media or a matching catalogue record', async () => {
  const { normalizeMessage, resolveSticker } = await import('../dist/adapter.js');
  const url = 'https://stickers.zalo.zdn.vn/42.webp';
  const live = (content) =>
    normalizeMessage({ type: 1, threadId: '123', data: { msgType: 'chat.sticker', msgId: '991', content } });
  assert.equal(live({ href: url }).attachment.url, url);
  assert.equal(live({ href: 'https://evilzdn.vn/a' }).attachment, undefined);
  const raw = { id: 42 };
  const api = {
    getStickersDetail: async (id) => [
      { id: 43, stickerUrl: url + 'x' },
      { id, stickerWebpUrl: url, stickerSpriteUrl: url + '.png', totalFrames: 8, duration: 800 },
    ],
  };
  const result = await resolveSticker(api, raw, live(raw));
  assert.equal(result.kind, 'image');
  assert.equal(result.attachment.url, url);
  assert.deepEqual(result.attachment.animation, { sprite: url + '.png', frames: 8, duration: 800 });
  assert.equal(result.group, true);
  assert.equal((await resolveSticker({ getStickersDetail: async () => [] }, raw, live(raw))).unsupported, true);
});

test('live GIFs use original CDN media and exclude unrelated links', async () => {
  const { normalizeMessage } = await import('../dist/adapter.js');
  const gif = (href) =>
    normalizeMessage({
      type: 0,
      threadId: '12',
      data: { msgId: '100', msgType: 'chat.gif', content: { href, thumb: 'https://preview.zdn.vn/first.png' } },
    });
  const url = 'https://media.zdn.vn/animation.gif';
  assert.equal(gif(url).attachment.url, url);
  assert.equal(gif(url).attachment.thumb, undefined);
  assert.equal(gif(url).kind, 'image');
  assert.equal(gif('https://example.com/img.gif').attachment, undefined);
});

test('Zalo voice previews accept only trusted media links', async () => {
  const { normalizeMessage } = await import('../dist/adapter.js');
  const voice = (href) =>
    normalizeMessage({ type: 0, threadId: '12', data: { msgId: '101', msgType: 'chat.voice', content: { href } } });
  assert.equal(voice('https://media.zdn.vn/test.m4a').attachment.filename, 'voice.m4a');
  assert.equal(voice('https://example.org/test.m4a').attachment, undefined);
});

test('Zalo typing and recorded audio target the same conversation', async () => {
  const { ZaloAdapter } = await import('../dist/adapter.js');
  const adapter = new ZaloAdapter();
  const sent = [];
  adapter.api = {
    sendTypingEvent: async (...args) => sent.push(args),
    uploadAttachment: async () => [{ fileUrl: 'https://files.zdn.vn/voice.m4a' }],
    sendVoice: async (options, ...args) => {
      sent.push(args);
      return { msgId: '102' };
    },
  };
  await adapter.typing('12', true);
  assert.equal(await adapter.sendFile('12', true, 'voice.m4a', Buffer.alloc(16)), '102');
  assert.deepEqual(sent, [
    ['12', 1],
    ['12', 1],
  ]);
});
