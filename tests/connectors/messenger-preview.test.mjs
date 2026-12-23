import test from 'node:test';
import assert from 'node:assert/strict';
import { personalPreview } from '../../src/features/messenger/personalPreview.ts';

test('The list uses the open chat’s last message and time until its source changes', () => {
  const thread = { id: '12', preview: 'Bạn: earlier' };
  const chat = { thread, messages: [{ text: 'earlier', self: true, at: 1 }, { text: ':))', self: false, at: 2 }] };
  const last = personalPreview(thread, chat);
  assert.equal(last.preview, ':))');
  assert.equal(last.timestamp, 2);
  assert.equal(personalPreview(thread, null, last), last);
  assert.equal(personalPreview({ ...thread, preview: 'new' }, chat, last), undefined);
  assert.equal(personalPreview({ ...thread, id: '123' }, chat), undefined);
  assert.equal(personalPreview(thread, { ...chat, pending: true }), undefined);
  chat.messages.push({ self: true, hasImage: true, text: '', at: 3 });
  assert.equal(personalPreview(thread, chat).preview, 'Bạn: [Ảnh]');
});

test('A new own message from another device takes precedence until the full message arrives', () => {
  const thread = { id: '12', preview: 'Bạn: new', selfUpdate: { text: 'new', at: 145000 } };
  const chat = { thread, messages: [{ text: 'old', self: false, at: 60000 }] };
  assert.equal(personalPreview(thread, chat).preview, 'Bạn: new');
  assert.equal(personalPreview(thread, null).timestamp, 145000);
  chat.messages.push({ text: 'new message', self: true, at: 120000 });
  assert.equal(personalPreview(thread, chat).preview, 'Bạn: new message');
  chat.messages.push({ text: 'reply', self: false, at: 180000 });
  assert.equal(personalPreview(thread, chat).preview, 'reply');
});
