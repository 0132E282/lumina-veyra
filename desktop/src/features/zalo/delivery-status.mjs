// Delivery state of own messages, reported by Zalo (delivered_messages / seen_messages events).
// Source: zca-js listener via workers/personal/zalo. Stored in memory only, scoped by account + thread + messageId.
// "sent" is implicit (a message with a server messageId); only delivered/seen are tracked here.
const RANK = { delivered: 1, seen: 2 };
const store = new Map();
const listeners = new Set();
let version = 0;

export const deliveryKey = (account, group, threadId, messageId) =>
  JSON.stringify([account, !!group, threadId, messageId]);

// Forward-only: never downgrade seen to delivered.
export function upgradeDelivery(current, next) {
  const currentRank = RANK[current] ?? 0;
  const nextRank = RANK[next] ?? 0;
  return nextRank > currentRank ? next : currentRank ? current : null;
}

export function receiveDelivery(account, event) {
  const { threadId, group, messageIds, state } = event ?? {};
  if (!account || !threadId || !RANK[state] || !Array.isArray(messageIds)) return;
  let changed = false;
  for (const id of messageIds) {
    if (typeof id !== 'string' || !id) continue;
    const key = deliveryKey(account, group, threadId, id);
    const next = upgradeDelivery(store.get(key), state);
    if (next && next !== store.get(key)) {
      store.delete(key);
      store.set(key, next);
      changed = true;
    }
  }
  while (store.size > 2000) store.delete(store.keys().next().value);
  if (changed) {
    version += 1;
    listeners.forEach((fn) => fn());
  }
}

export const readDelivery = (account, group, threadId, messageId) =>
  store.get(deliveryKey(account, group, threadId, messageId)) ?? null;
export const subscribeDelivery = (fn) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const deliveryVersion = () => version;
export const deliveryLabel = (state) => (state === 'seen' ? 'Đã xem' : state === 'delivered' ? 'Đã nhận' : 'Đã gửi');
