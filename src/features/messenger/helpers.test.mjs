import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sortConversations,
  mergeMessages,
  replyWindow,
  isInvalidTokenError,
  attachmentLabel,
  previewText,
  threadKey,
  messageBody,
  messageKind,
  REPLY_WINDOW_MS,
} from './helpers.mjs';

test('conversations are sorted newest first without mutating input', () => {
  const input = [
    { id: 'a', updatedTime: 1 },
    { id: 'b', updatedTime: 3 },
    { id: 'c', updatedTime: 2 },
  ];
  assert.deepEqual(
    sortConversations(input).map((c) => c.id),
    ['b', 'c', 'a'],
  );
  assert.equal(input[0].id, 'a');
});
test('mergeMessages de-duplicates and orders oldest first', () => {
  const merged = mergeMessages(
    [
      { id: '1', createdTime: 10, text: 'old' },
      { id: '2', createdTime: 20 },
    ],
    [
      { id: '1', createdTime: 10, text: 'new' },
      { id: '0', createdTime: 5 },
    ],
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ['0', '1', '2'],
  );
  assert.equal(merged[1].text, 'new');
});
test('reply window follows the last customer message only', () => {
  const now = 10 * REPLY_WINDOW_MS;
  assert.deepEqual(replyWindow([{ self: true, createdTime: now }], now), {
    known: false,
    open: true,
    lastCustomerAt: 0,
  });
  assert.equal(
    replyWindow(
      [
        { self: false, createdTime: now - REPLY_WINDOW_MS - 1 },
        { self: true, createdTime: now },
      ],
      now,
    ).open,
    false,
  );
  assert.equal(replyWindow([{ self: false, createdTime: now - 1000 }], now).open, true);
});
test('invalid token errors are detected', () => {
  assert.equal(isInvalidTokenError('Token Page không hợp lệ hoặc đã hết hạn.'), true);
  assert.equal(isInvalidTokenError('Mất kết nối mạng.'), false);
  assert.equal(isInvalidTokenError('Facebook đang giới hạn tần suất yêu cầu. Hãy thử lại sau.'), false);
  assert.equal(isInvalidTokenError('Chưa kết nối Page này.'), true);
  assert.equal(isInvalidTokenError(undefined), false);
});
test('labels and keys', () => {
  assert.equal(attachmentLabel({ kind: 'image', name: null }), '[Ảnh]');
  assert.equal(attachmentLabel({ kind: 'file', name: 'a.pdf' }), '[Tệp: a.pdf]');
  assert.equal(previewText('', 2), 'Tin nhắn mới');
  assert.equal(previewText('hi', null), 'hi');
  assert.equal(threadKey('p', 'c'), 'messenger:p|c');
});
test('attachments become typed placeholders', () => {
  assert.equal(
    messageBody({
      text: 'hi',
      attachments: [
        { kind: 'image', name: null },
        { kind: 'other', name: null },
      ],
    }),
    'hi\n[Ảnh]\n[Tệp]',
  );
  assert.equal(messageBody({ text: '', attachments: [{ kind: 'file', name: 'a.pdf' }] }), '[Tệp: a.pdf]');
  assert.equal(messageKind({ text: '', attachments: [{ kind: 'image', name: null }] }), 'image');
  assert.equal(messageKind({ text: 'x', attachments: [{ kind: 'image', name: null }] }), undefined);
});

test('fileFromText đọc tin tệp của trang (có hoặc không có dung lượng, và câu cũ)', async () => {
  const { fileFromText } = await import('./helpers.mjs');
  assert.deepEqual(fileFromText('[Tệp: CV.pdf (22,97 KB)]'), { name: 'CV.pdf', size: '22,97 KB' });
  assert.deepEqual(fileFromText('[Tệp: cv (1).pdf]'), { name: 'cv (1).pdf' });
  assert.deepEqual(fileFromText('Có một file đính kèm, tên là CV.pdf'), { name: 'CV.pdf' });
  assert.equal(fileFromText('em gửi jd ạ'), null);
});
