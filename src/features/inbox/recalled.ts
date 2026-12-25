import { invoke } from '@/features/zalo/transport';
import { useSyncExternalStore } from 'react';

// Recalled messages: Zalo confirms a recall (our own request or another device/person). Lumina keeps only the
// ids of recalled messages per account, locally, so history stays in the cache and shows "đã được thu hồi".
export const RECALLED_TEXT = 'Tin nhắn đã được thu hồi';
export type RecallTarget = { account: string; threadId: string; group: boolean; messageId: string };
export type RecallResult = 'ok' | 'too_old' | 'unavailable' | 'failed';
type UndoEvent = {
  type: string;
  requestId?: string;
  threadId?: string;
  group?: boolean;
  messageId?: string | null;
  code?: string;
};

const KEY = 'lumina.zalo.recalled.v1';
const LIMIT = 2000;
const key = (group: boolean, threadId: string, messageId: string) => `${group ? 'g' : 'u'}:${threadId}:${messageId}`;
const ID = /^\d{1,128}$/;
const waiting = new Map<string, (result: RecallResult) => void>();
const listeners = new Set<() => void>();
let version = 0;
let store: Map<string, string[]> | null = null;

function load() {
  if (store) return store;
  store = new Map();
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (raw && typeof raw === 'object')
      for (const [account, ids] of Object.entries(raw))
        if (ID.test(account) && Array.isArray(ids))
          store.set(account, ids.filter((id): id is string => typeof id === 'string').slice(-LIMIT));
  } catch {
    // A damaged local copy only loses the "recalled" marks; the messages themselves are untouched.
  }
  return store;
}

function mark(account: string, group: boolean, threadId: string, messageId: string) {
  if (![account, threadId, messageId].every((id) => ID.test(id))) return;
  const all = load();
  const id = key(group, threadId, messageId);
  const ids = all.get(account) ?? [];
  if (ids.includes(id)) return;
  all.set(account, [...ids, id].slice(-LIMIT));
  version += 1;
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // Storage unavailable: the mark still lasts for this session.
  }
  listeners.forEach((fn) => fn());
}

export const isRecalled = (account: string | undefined, group: boolean, threadId: string, messageId: string) =>
  !!account &&
  !!load()
    .get(account)
    ?.includes(key(group, threadId, messageId));
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
/** Changes whenever a message is marked recalled; use it as a memo dependency. */
export const useRecalledVersion = () =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );

const resultOf = (code: string | undefined): RecallResult =>
  code === 'too_old' || code === 'unavailable' ? code : 'failed';

/** Handles the worker's `undo` / `undo_error` events (own request, another device, or the other person). */
export function receiveUndo(selectedAccount: string, event: UndoEvent) {
  const pending = event.requestId ? waiting.get(event.requestId) : undefined;
  if (event.type === 'undo') {
    if (typeof event.threadId === 'string' && typeof event.messageId === 'string')
      mark(selectedAccount, !!event.group, event.threadId, event.messageId);
    pending?.('ok');
  } else pending?.(resultOf(event.code));
}

/** Asks Zalo to recall one of this account's messages for everyone. Marks it only after Zalo confirms. */
export async function recallMessage(target: RecallTarget): Promise<RecallResult> {
  const requestId = crypto.randomUUID();
  try {
    return await new Promise<RecallResult>((resolve) => {
      const timeout = setTimeout(() => resolve('failed'), 10000);
      waiting.set(requestId, (result) => {
        clearTimeout(timeout);
        // Mark for the account that made the request, even if the user switched account meanwhile.
        if (result === 'ok') mark(target.account, target.group, target.threadId, target.messageId);
        resolve(result);
      });
      void invoke('zalo_undo', { ...target, requestId }).catch(() => {
        clearTimeout(timeout);
        resolve('failed');
      });
    });
  } finally {
    waiting.delete(requestId);
  }
}

export const RECALL_ERRORS: Record<Exclude<RecallResult, 'ok'>, string> = {
  too_old: 'Zalo không cho thu hồi tin này (có thể đã quá thời hạn)',
  unavailable: 'Không thu hồi được tin này (thiếu dữ liệu gốc)',
  failed: 'Không thu hồi được. Thử lại sau.',
};
