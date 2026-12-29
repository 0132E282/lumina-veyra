type Timer = ReturnType<typeof setTimeout>;
type Schedule = (callback: () => void, delay: number) => Timer;
type Cancel = (timer: Timer) => void;

/** Discards callbacks that were already queued when the text or scope changed. */
export function createVeyraDebounce(schedule: Schedule = setTimeout, cancel: Cancel = clearTimeout) {
  let timer: Timer | null = null;
  let generation = 0;
  function stop() {
    generation += 1;
    if (timer !== null) cancel(timer);
    timer = null;
  }
  return {
    schedule(callback: () => void) {
      stop();
      const current = generation;
      timer = schedule(() => {
        if (current !== generation) return;
        timer = null;
        callback();
      }, 2000);
    },
    cancel: stop,
  };
}
