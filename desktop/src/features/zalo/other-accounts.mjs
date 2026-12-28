// Pure helpers for the "all accounts" view: which accounts need a refresh, what to load when a thread of another
// account opens, and a small priority queue (limited concurrency) for the SQLite snapshot loads.

// Stale-while-revalidate: old data stays on screen; only the background reload is decided here.
export function accountsDue({ ids, full, loadedAt, stale, now, ttlMs }) {
  return ids.filter((id) => stale.has(id) || !full.has(id) || now - (loadedAt.get(id) ?? 0) > ttlMs);
}

// Only accounts the user already opened are ever refreshed; unknown accounts are never loaded implicitly.
export function accountsToRefresh({ loaded, selected, known, stale, loadedAt, now, ttlMs }) {
  return loaded.filter(
    (id) => id !== selected && known.includes(id) && (stale.has(id) || now - (loadedAt.get(id) ?? 0) > ttlMs),
  );
}

// Load one account's full snapshot only on a user action; skip the selected one, in-flight and fresh ones.
export function shouldLoadOnDemand({ id, selected, inflight, loaded, stale, loadedAt, now, ttlMs }) {
  if (!id || id === selected || inflight.has(id)) return false;
  if (!loaded.has(id)) return true;
  return stale.has(id) || now - (loadedAt.get(id) ?? 0) > ttlMs;
}

// What opening a thread of another account must do.
//  'none'   -> show what we have (messages exist, or the thread was already loaded and is truly empty)
//  'thread' -> load only this thread now (high priority)
export function otherOpenPlan({ threadMessages, threadLoaded }) {
  if (threadMessages > 0 || threadLoaded) return 'none';
  return 'thread';
}

// 'content' | 'loading' | 'empty' for a thread of another account; never blank.
export function otherThreadView({ threadMessages, threadState }) {
  if (threadMessages > 0) return 'content';
  return threadState === 'done' ? 'empty' : 'loading';
}

export function createPriorityQueue(concurrency) {
  const waiting = [];
  const running = new Map();
  const queued = new Map();
  const pump = () => {
    while (running.size < concurrency && waiting.length) {
      const job = waiting.shift();
      queued.delete(job.key);
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          running.delete(job.key);
          pump();
        });
      running.set(job.key, job.promise);
    }
  };
  return {
    // Same key while queued/running shares one job; a high-priority request moves a queued job to the front.
    enqueue(key, task, priority = 'low') {
      const active = running.get(key);
      if (active) return active;
      const existing = queued.get(key);
      if (existing) {
        if (priority === 'high') {
          waiting.splice(waiting.indexOf(existing), 1);
          waiting.unshift(existing);
        }
        return existing.promise;
      }
      const job = { key, task };
      job.promise = new Promise((resolve, reject) => {
        job.resolve = resolve;
        job.reject = reject;
      });
      queued.set(key, job);
      if (priority === 'high') waiting.unshift(job);
      else waiting.push(job);
      pump();
      return job.promise;
    },
    pending() {
      return waiting.length + running.size;
    },
  };
}
