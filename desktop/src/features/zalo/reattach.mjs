// Replay only the authenticated service's current attempt; do not start or stop a worker.
export function replayAttached(attached, listener) {
  if (!attached.attemptId) return;
  listener({
    type: 'reattach',
    attemptId: attached.attemptId,
    connected: attached.connected,
    pendingSends: attached.pendingSends,
  });
  for (const event of attached.events) if (event.attemptId === attached.attemptId) listener(event);
  if (attached.pendingSends) listener({ type: 'reattach_pending' });
}
