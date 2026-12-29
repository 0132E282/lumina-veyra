import { pollLuminaEvents } from '@/shared/luminaCli';

type Subscriber = { onEvent: (event: unknown) => void; onInterrupted?: () => void };

const topics = new Map<string, Set<Subscriber>>();
let cursor = 0;
let running = false;

const active = () => [...topics.values()].some((set) => set.size > 0);

function interruptSubscribers() {
  topics.forEach((set) => set.forEach((subscriber) => subscriber.onInterrupted?.()));
}

async function run() {
  while (active()) {
    try {
      const batch = await pollLuminaEvents(cursor);
      // A lower `latest` means the CLI was restarted; `lost` means the queue overflowed. Either way state is unknown.
      const restarted = batch.latest < cursor;
      if (restarted || (batch.lost && cursor > 0)) {
        interruptSubscribers();
        if (restarted) {
          cursor = 0;
          continue;
        }
      }
      for (const item of batch.events) {
        cursor = Math.max(cursor, item.id);
        topics.get(item.topic)?.forEach((subscriber) => subscriber.onEvent(item.event));
      }
      if (batch.events.length === 0) cursor = Math.max(cursor, batch.latest);
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
  running = false;
}

/** Receives one topic of the CLI event feed until the returned function is called. */
export function subscribeLuminaEvents(
  topic: string,
  onEvent: (event: unknown) => void,
  onInterrupted?: () => void,
): () => void {
  const set = topics.get(topic) ?? new Set<Subscriber>();
  const subscriber = { onEvent, onInterrupted };
  set.add(subscriber);
  topics.set(topic, set);
  if (!running) {
    running = true;
    void run();
  }
  return () => {
    set.delete(subscriber);
  };
}
