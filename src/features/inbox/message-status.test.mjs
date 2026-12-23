import assert from 'node:assert/strict';
import test from 'node:test';
import { messageStatus } from './message-status.mjs';

test('Đang gửi: chưa có messageId từ Zalo', () => {
  assert.equal(messageStatus({ id: '123e4567-e89b-12d3-a456-426614174000' }).state, 'sending');
  assert.equal(messageStatus({ delivery: 'sending', id: '' }).label, 'Đang gửi…');
});
test('Đã gửi: có messageId, chưa có biên nhận', () => {
  const s = messageStatus({ id: '7364' });
  assert.deepEqual([s.state, s.label, s.icon], ['sent', 'Đã gửi', '✓']);
});
test('Đã nhận: biên nhận delivered', () => {
  const s = messageStatus({ id: '7364', receipt: 'delivered' });
  assert.deepEqual([s.state, s.label, s.icon], ['delivered', 'Đã nhận', '✓✓']);
});
test('Đã xem: biên nhận seen', () => {
  assert.equal(messageStatus({ id: '7364', receipt: 'seen' }).label, 'Đã xem');
});
test('Gửi lỗi', () => {
  assert.equal(messageStatus({ delivery: 'failed', id: '1', receipt: 'seen' }).state, 'failed');
});
test('Biểu cảm/giá trị lạ không suy ra Đã nhận', () => {
  assert.equal(messageStatus({ id: '7364', receipt: 'reaction' }).state, 'sent');
});
