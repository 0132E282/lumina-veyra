import { modelOption } from '@/features/ai/aiCli';
import { AI_ACCOUNT_PERMISSION_EVENT, aiKey, policy } from '@/features/inbox/ai-policy';
import { readOnlyValue, writableZaloIds, subscribeReadOnly } from '@/features/inbox/read-only';
import { zaloThreadDenials, zaloThreadGrants } from '@/features/inbox/ai-thread-grant';
import { hasNativeBridge, invoke } from '@/features/zalo/transport';

let started = false;
let last = '';
let queue: Promise<void> = Promise.resolve();
let pending = 0;
let syncState: 'pending' | 'ready' | 'error' = 'pending';
const listeners = new Set<() => void>();
export const getZaloPermissionSyncState = () => syncState;
export function subscribeZaloPermissionSync(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(status: typeof syncState) {
  if (status === syncState) return;
  syncState = status;
  for (const listener of listeners) listener();
}

export const AI_THREAD_PERMISSION_EVENT = 'lumina-ai-thread-permission';

/** Serialize updates and read storage inside the queue, so stale snapshots cannot restore permission. */
export function syncZaloReadOnly(force = false): Promise<void> {
  if (!hasNativeBridge()) {
    publish('error');
    return Promise.reject(new Error('Chưa kết nối dịch vụ Zalo.'));
  }
  pending += 1;
  publish('pending');
  const next = queue
    .catch(() => {})
    .then(async () => {
      try {
        const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
        const accountMayWrite = (id: string) =>
          !readOnlyValue(localStorage, 'zalo:' + id) && policy(localStorage.getItem(aiKey('zalo:' + id))).write;
        const accounts = writableZaloIds(keys, localStorage)
          .filter((id) => accountMayWrite(id) && policy(localStorage.getItem(aiKey('zalo:' + id))).defaultOn)
          .slice(0, 100);
        const availableModel = (id: string) => !!modelOption(id);
        const threads = zaloThreadGrants(keys, localStorage, availableModel, accountMayWrite).slice(0, 10000);
        const deniedThreads = zaloThreadDenials(keys, localStorage, availableModel);
        if (deniedThreads.length > 10000) throw new Error('Quá nhiều quyền hội thoại để đồng bộ an toàn.');
        const body = JSON.stringify({ accounts, threads, deniedThreads });
        if (body === last && !force) return;
        await invoke('zalo_read_only_configure', { accounts, threads, deniedThreads });
        last = body;
      } catch (error) {
        last = '';
        // On invalid or unreadable settings, clear native AI permissions if the bridge is reachable.
        try {
          await invoke('zalo_read_only_configure', { accounts: [], threads: [], deniedThreads: [] });
        } catch {
          /* native bridge unavailable */
        }
        throw error;
      }
    });
  queue = next.catch(() => {
    last = '';
  });
  void next.then(
    () => {
      pending -= 1;
      if (pending === 0) publish('ready');
    },
    () => {
      pending -= 1;
      if (pending === 0) publish('error');
    },
  );
  return next;
}

export function startZaloReadOnlySync() {
  if (started) return;
  started = true;
  const run = () => void syncZaloReadOnly().catch(() => {});
  run();
  subscribeReadOnly(run);
  window.addEventListener(AI_THREAD_PERMISSION_EVENT, run);
  window.addEventListener(AI_ACCOUNT_PERMISSION_EVENT, run);
}
