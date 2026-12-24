import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

type FileEvent = { request: string; ok: boolean; path?: string; error?: string };

/** Downloads the file of a Messenger message into the Downloads folder: the app asks the open page for the link, then fetches it itself. Resolves with the saved path. */
export async function downloadMessengerFile(
  account: string,
  threadId: string,
  token: string,
  name: string,
): Promise<string> {
  const request = crypto.randomUUID();
  let finish: (event: FileEvent) => void = () => undefined;
  const done = new Promise<FileEvent>((resolve) => {
    finish = resolve;
  });
  const unlisten = await listen<FileEvent>('messenger-file', ({ payload }) => {
    if (payload.request === request) finish(payload);
  });
  const timeout = setTimeout(() => finish({ request, ok: false, error: 'Quá thời gian chờ tải tệp.' }), 90_000);
  try {
    await invoke('messenger_download_file', { account, threadId, messageId: token, requestId: request, name });
    const result = await done;
    if (!result.ok || !result.path) throw new Error(result.error || 'Không tải được tệp.');
    return result.path;
  } finally {
    clearTimeout(timeout);
    unlisten();
  }
}
