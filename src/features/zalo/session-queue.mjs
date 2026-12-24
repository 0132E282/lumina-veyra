// Serialize stop/start requests and invalidate completions from older UI attempts.
export function createSessionQueue() {
  let sequence = 0;
  let tail = Promise.resolve();
  return {
    next() {
      return ++sequence;
    },
    current(value) {
      return value === sequence;
    },
    enqueue(action) {
      tail = tail.catch(() => {}).then(action);
      return tail;
    },
  };
}
