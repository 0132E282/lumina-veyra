import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSessionExpiredError,
  attachmentLabel,
  messageText,
  messageKind,
  sortConversations,
  sortMessages,
  threadKey,
} from './helpers.mjs';

test('attachments become placeholders', () => {
  assert.equal(attachmentLabel({ kind: 'image', name: null }), '[Ảnh]');
  assert.equal(attachmentLabel({ kind: 'file', name: 'cv.pdf' }), '[Tệp: cv.pdf]');
  assert.equal(attachmentLabel({ kind: 'file', name: null }), '[Tệp]');
  assert.equal(attachmentLabel({ kind: 'other', name: null }), '[Tệp đính kèm]');
});

test('message text combines text and placeholders', () => {
  assert.equal(messageText({ text: 'Hi', attachments: [{ kind: 'image', name: null }] }), 'Hi\n[Ảnh]');
  assert.equal(messageText({ text: '', attachments: [{ kind: 'file', name: 'a.pdf' }] }), '[Tệp: a.pdf]');
  assert.equal(messageText({ text: ' ', attachments: [] }), 'Tin nhắn không có nội dung văn bản');
});

test('kind only for text-less messages', () => {
  assert.equal(messageKind({ text: 'x', attachments: [{ kind: 'image', name: null }] }), undefined);
  assert.equal(messageKind({ text: '', attachments: [{ kind: 'image', name: null }] }), 'image');
  assert.equal(messageKind({ text: '', attachments: [{ kind: 'other', name: null }] }), undefined);
});

test('sorting does not mutate input', () => {
  const c = [{ updatedTime: 1 }, { updatedTime: 3 }];
  assert.deepEqual(
    sortConversations(c).map((x) => x.updatedTime),
    [3, 1],
  );
  assert.equal(c[0].updatedTime, 1);
  assert.deepEqual(
    sortMessages([{ createdTime: 5 }, { createdTime: 2 }]).map((x) => x.createdTime),
    [2, 5],
  );
});

test('session errors are detected', () => {
  assert.equal(isSessionExpiredError('Phiên LinkedIn đã hết hạn, hãy kết nối lại.'), true);
  assert.equal(isSessionExpiredError('Mất kết nối mạng.'), false);
  assert.equal(isSessionExpiredError(undefined), false);
});

test('thread key', () => assert.equal(threadKey('a', 'b'), 'a:b'));
