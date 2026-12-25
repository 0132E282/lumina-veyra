import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type UnsendResult = 'ok' | 'not-found' | 'failed' | 'busy' | 'no-chat';
type UnsendEvent = { request: string; ok: boolean; reason?: string };

export const UNSEND_ERRORS: Record<Exclude<UnsendResult, 'ok'>, string> = {
  'not-found': 'Không tìm thấy nút thu hồi trên trang Messenger (có thể giao diện đã đổi).',
  failed: 'Messenger không cho thu hồi tin này.',
  busy: 'Hãy mở đúng hội thoại rồi thử lại.',
  'no-chat': 'Hãy mở đúng hội thoại rồi thử lại.',
};

/** Asks the account's Messenger page to unsend one of its own messages for everyone, and resolves with what the page reported. */
export async function unsendMessengerMessage(account: string, threadId: string, token: string): Promise<UnsendResult> {
  const request = crypto.randomUUID();
  let finish: (result: UnsendResult) => void = () => undefined;
  const done = new Promise<UnsendResult>((resolve) => {
    finish = resolve;
  });
  const unlisten = await listen<UnsendEvent>('messenger-unsend', ({ payload }) => {
    if (payload.request !== request) return;
    const reason = payload.reason;
    finish(payload.ok ? 'ok' : reason === 'not-found' || reason === 'busy' || reason === 'no-chat' ? reason : 'failed');
  });
  const timeout = setTimeout(() => finish('failed'), 12_000);
  try {
    await invoke('messenger_unsend', { account, threadId, messageId: token, requestId: request });
    return await done;
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timeout);
    unlisten();
  }
}
