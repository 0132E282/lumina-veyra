type ChannelPollingOptions = {
  listMs: number;
  openMs: number;
  refreshList: () => void | Promise<unknown>;
  /** Runs on the open-conversation tick; the channel decides what (if anything) is open. */
  refreshOpen: () => void | Promise<unknown>;
};

/**
 * Reference-counted polling shared by channel stores. The first acquire refreshes the list at once and starts
 * both intervals (ticks are skipped while the document is hidden); the last release stops them.
 * Per-account state stays inside the channel callbacks.
 */
export function createChannelPolling({ listMs, openMs, refreshList, refreshOpen }: ChannelPollingOptions) {
  let consumers = 0;
  let timers: ReturnType<typeof setInterval>[] = [];
  const whenVisible = (run: () => void | Promise<unknown>) => () => {
    if (!document.hidden) void run();
  };
  function stop() {
    timers.forEach(clearInterval);
    timers = [];
  }
  function start() {
    stop();
    void refreshList();
    timers = [setInterval(whenVisible(refreshList), listMs), setInterval(whenVisible(refreshOpen), openMs)];
  }
  return function acquire(): () => void {
    consumers += 1;
    if (consumers === 1) start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      consumers -= 1;
      if (consumers === 0) stop();
    };
  };
}
