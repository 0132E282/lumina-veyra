import test from 'node:test';
import assert from 'node:assert/strict';
import { countLabels, lastOwn, pinnedFirst } from '../../src/features/inbox/inbox-index.ts';

test('Only the latest outgoing message has a status', () => {
  const a = { self: true }, b = { self: true }, incoming = { self: false };
  assert.equal(lastOwn([]) == null, true);
  assert.equal(lastOwn([incoming]) == null, true);
  assert.equal(lastOwn([a, incoming, b, incoming]), b);
});

test('Label counts reflect distinct conversations', () => {
  const counts = countLabels({ a: ['red', 'red'], b: ['red', 'blue'], c: [] });
  assert.deepEqual([...counts], [['red', 2], ['blue', 1]]);
});

test('Pinning preserves order within each group and the source array', () => {
  const rows = Object.freeze([1, 2, 3, 4, 5]);
  assert.deepEqual(pinnedFirst(rows, n => n % 2 === 0), [2, 4, 1, 3, 5]);
});

import { firstRanked } from '../../src/features/inbox/inbox-index.ts';
import { inspectFile, planFiles } from '../../src/features/inbox/chat-file.ts';

test('Ranked batches preserve ties and agree with full sort on unordered, ascending and descending feeds', () => {
  const rows = Array.from({ length: 5000 }, (_, id) => ({ id, rank: (id * 79) % 211 }));
  const compare = (a, b) => b.rank - a.rank;
  const sorted = rows.toSorted(compare);
  const assertRanked = (input) => {
    const expected = input.toSorted(compare);
    for (const k of [0, 1, 30, 60, rows.length + 1]) {
      assert.deepEqual(firstRanked(input.values(), k, compare), expected.slice(0, k));
    }
  };
  for (const input of [rows, sorted, [...sorted].reverse()]) assertRanked(input);
});

test('MP4 has a separate size cap and must have an ftyp marker', async () => {
  const video = new File(['0000ftypisom', new Uint8Array(1048576)], 'clip.MP4');
  const big = new File([new Uint8Array(5242881)], 'large.mp4');
  const text = new File([new Uint8Array(1048577)], 'large.txt');
  assert.deepEqual(planFiles([video, big, text]), {sendable:[video], skipped:2});
  await inspectFile(video);
  await assert.rejects(inspectFile(new File(['0000fakeisom'], 'fake.mp4')), /MP4/);
});

import { MessageEvents } from '../../src/features/inbox/message-events.ts';

test('Account baselines and replay suppression distinguish threads and groups sharing an id', () => {
  const events = new MessageEvents();
  const first = { threadId: 'a', group: false, id: '1' };
  const second = { ...first, threadId: 'b' };
  const group = { ...first, group: true };
  assert.deepEqual(events.collect([first], 'one'), []);
  assert.deepEqual(events.collect([first, second, second, group], 'one').map(e => e.message), [second, group]);
  assert.deepEqual(events.collect([first], 'two'), []);
  assert.deepEqual(events.collect([], 'one'), []);
  assert.deepEqual(events.collect([first, second, group], 'one'), []);
});
