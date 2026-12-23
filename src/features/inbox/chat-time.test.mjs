import assert from 'node:assert/strict';
import test from 'node:test';
import { dayLabel, listTimeLabel, timeLabel, toMs } from './chat-time.ts';

test('Chat omits invalid timestamps without breaking the conversation', () => {
  for (const value of ['1760000000000000000', 'Infinity', 'invalid']) {
    assert.equal(toMs(value), 0);
    assert.equal(dayLabel(toMs(value)), '');
    assert.equal(timeLabel(value), '');
    assert.equal(listTimeLabel(value), '');
  }
  assert.equal(dayLabel(Number.NaN), '');
});

test('Chat accepts both seconds and milliseconds', () => {
  assert.equal(toMs('1760000000'), 1760000000000);
  assert.equal(toMs('1760000000000'), 1760000000000);
  assert.ok(dayLabel(1760000000000));
});
