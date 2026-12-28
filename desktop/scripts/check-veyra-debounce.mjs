import test from 'node:test';
import assert from 'node:assert/strict';
import { createVeyraDebounce } from '../src/features/agent/veyraDebounce.ts';

function fakeClock() {
  let now = 0, next = 0;
  const jobs = new Map();
  return {
    schedule(fn, delay) { const id = ++next; jobs.set(id, { fn, at: now + delay }); return id; },
    cancel(id) { jobs.delete(id); },
    tick(ms) { now += ms; for (const [id, job] of [...jobs]) if (job.at <= now) { jobs.delete(id); job.fn(); } },
    callbacks() { return [...jobs.values()].map((job) => job.fn); },
  };
}

test('waits two seconds after the latest input, without duplicate calls', () => {
  const clock = fakeClock(), seen = [];
  const debounce = createVeyraDebounce(clock.schedule, clock.cancel);
  debounce.schedule(() => seen.push('old'));
  clock.tick(1500);
  debounce.schedule(() => seen.push('new'));
  clock.tick(1999);
  assert.deepEqual(seen, []);
  clock.tick(1);
  clock.tick(5000);
  assert.deepEqual(seen, ['new']);
});

test('cancel on Enter, close or context change prevents queued stale callbacks', () => {
  const clock = fakeClock(), seen = [];
  const debounce = createVeyraDebounce(clock.schedule, clock.cancel);
  debounce.schedule(() => seen.push('stale'));
  const alreadyQueued = clock.callbacks()[0];
  debounce.cancel();
  alreadyQueued();
  clock.tick(2000);
  assert.deepEqual(seen, []);
});
