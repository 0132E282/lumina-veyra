import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptsAttempt, statusAfterStop } from '../../../../src/features/zalo/attempt.mjs';
test('late stop/error from older or cancelled attempt cannot replace active UI state', () => {
  assert.equal(acceptsAttempt('new-attempt', 'old-attempt'), false);
  assert.equal(acceptsAttempt(null, 'old-attempt'), false);
  assert.equal(acceptsAttempt('new-attempt', undefined), false);
  assert.equal(acceptsAttempt('new-attempt', 'new-attempt'), true);
});
test('worker stop preserves an existing failure and explains early startup exit', () => {
  assert.deepEqual(statusAfterStop('Kết nối thất bại', 'Mã QR hết hạn', false), {
    status: 'Kết nối thất bại',
    error: 'Mã QR hết hạn',
  });
  assert.match(statusAfterStop('Đang tạo mã QR…', null, false).error, /Node.js/);
  assert.deepEqual(statusAfterStop('Đã kết nối · thử nghiệm', null, false), { status: 'Đã ngắt kết nối', error: null });
});
