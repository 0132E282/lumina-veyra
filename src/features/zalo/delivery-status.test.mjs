import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryLabel, readDelivery, receiveDelivery, upgradeDelivery } from './delivery-status.mjs';

test('Trạng thái chỉ tiến, không hạ cấp', () => {
  assert.equal(upgradeDelivery(undefined, 'delivered'), 'delivered');
  assert.equal(upgradeDelivery('delivered', 'seen'), 'seen');
  assert.equal(upgradeDelivery('seen', 'delivered'), 'seen');
  assert.equal(upgradeDelivery('seen', 'bogus'), 'seen');
  assert.equal(upgradeDelivery(undefined, 'bogus'), undefined);
});

test('Tách theo tài khoản, hội thoại, loại và messageId', () => {
  receiveDelivery('a1', { threadId: 't1', group: false, messageIds: ['m1'], state: 'seen' });
  receiveDelivery('a1', { threadId: 't1', group: false, messageIds: ['m1'], state: 'delivered' });
  assert.equal(readDelivery('a1', false, 't1', 'm1'), 'seen');
  assert.equal(readDelivery('a2', false, 't1', 'm1'), undefined);
  assert.equal(readDelivery('a1', true, 't1', 'm1'), undefined);
  assert.equal(readDelivery('a1', false, 't2', 'm1'), undefined);
  assert.equal(readDelivery('a1', false, 't1', 'm2'), undefined);
});

test('Bỏ qua dữ liệu không hợp lệ và nhãn mặc định là Đã gửi', () => {
  receiveDelivery('', { threadId: 't', messageIds: ['x'], state: 'seen' });
  receiveDelivery('a1', { threadId: 't', messageIds: [1, ''], state: 'seen' });
  receiveDelivery('a1', { threadId: 't', messageIds: ['x'], state: 'other' });
  assert.equal(readDelivery('a1', false, 't', 'x'), undefined);
  assert.equal(deliveryLabel(undefined), 'Đã gửi');
  assert.equal(deliveryLabel('delivered'), 'Đã nhận');
  assert.equal(deliveryLabel('seen'), 'Đã xem');
});
