type Timer = ReturnType<typeof setTimeout>;
type Schedule = (callback: () => void, delay: number) => Timer;
type Cancel = (timer: Timer) => void;

/** Discards callbacks that were already queued when the text or scope changed. */
export function createVeyraDebounce(schedule: Schedule = setTimeout, cancel: Cancel = clearTimeout) {
  let timer: Timer | undefined;
  let generation = 0;
  function stop() {
    generation += 1;
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  }
  return {
    schedule(callback: () => void) {
      stop();
      const current = generation;
      timer = schedule(() => {
        if (current !== generation) return;
        timer = undefined;
        callback();
      }, 2000);
    },
    cancel: stop,
  };
}
