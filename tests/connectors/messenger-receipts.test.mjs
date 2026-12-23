import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReadReceipts } from '../../src/features/messenger/readReceipts.ts';

test('Invalid Messenger receipts cannot crash the inbox or invalidate other accounts', () => {
  for (const raw of [null, 'null', '[]', '42', '{"personal":{}}']) {
    assert.deepEqual(parseReadReceipts(raw), {});
  }
  const data = parseReadReceipts('{"personal":false,"page":["seen",null]}');
  assert.deepEqual(data, { page: ['seen'] });
  assert.doesNotThrow(() => Object.values(data).map(ids => new Set(ids)));
});
