import test from 'node:test';
import assert from 'node:assert/strict';
import { remainingSeconds, formatCountdown } from '../../../../src/features/zalo/countdown.mjs';
test('countdown displays four minutes through zero and never becomes negative', () => {
  assert.equal(formatCountdown(remainingSeconds(240000, 0)), '04:00');
  assert.equal(formatCountdown(remainingSeconds(240000, 179100)), '01:01');
  assert.equal(formatCountdown(remainingSeconds(240000, 240000)), '00:00');
  assert.equal(formatCountdown(remainingSeconds(240000, 250000)), '00:00');
});
