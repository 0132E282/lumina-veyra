// Tracks the last user action (open conversation, send, switch account) so background work can yield.
export const IDLE_BEFORE_PREFETCH_MS = 5000;
let lastActivityAt = 0;
let epoch = 0;
export function touchUserActivity(now = Date.now()) {
  lastActivityAt = now;
  epoch += 1;
}
export const activityEpoch = () => epoch;
export const lastUserActivityAt = () => lastActivityAt;
// Pure: background work may run only after the user has been idle long enough.
export function isUserIdle(lastAt, now, idleMs = IDLE_BEFORE_PREFETCH_MS) {
  return !lastAt || now - lastAt >= idleMs;
}
// Pure: decides whether a prefetch loop must stop waiting on the worker (user acted after it started).
export function shouldYieldToUser(startedEpoch, currentEpoch) {
  return currentEpoch !== startedEpoch;
}
// Pure: what the message area shows for a selected conversation.
export function messageAreaState({ hasConversation, messageCount, cacheStatus, historyState, restoring }) {
  if (!hasConversation || messageCount > 0) return 'content';
  if (cacheStatus === 'loading' || historyState === 'loading' || restoring) return 'loading';
  return 'empty';
}
