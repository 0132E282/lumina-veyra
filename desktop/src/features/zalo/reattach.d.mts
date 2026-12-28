export function replayAttached<T>(
  attached: { attemptId: string | null; connected: boolean; pendingSends: boolean; events: T[] },
  listener: (event: T) => void,
): void;
