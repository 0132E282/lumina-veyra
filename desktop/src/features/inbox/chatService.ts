import { invoke } from '@/shared/cliBridge';
import { subscribeLuminaEvents } from '@/shared/luminaEvents';
import { resendChatNotifySettings } from '@/features/inbox/notification-settings';
import { invoke as tauriInvoke } from '@tauri-apps/api/core';

type ChatNotice = {
  accountId: string;
  eventId: string;
  sender: string;
  text: string;
  avatar: string | null;
  target: Record<string, unknown> | null;
};

/** The CLI reads the chats; only this app can show a desktop notification (and apply do-not-disturb, mutes and preview). */
function showNotice(event: unknown) {
  void tauriInvoke('notifications_message', event as ChatNotice).catch(() => {});
}

function restore() {
  void resendChatNotifySettings()
    .then(() => invoke('social_restore'))
    .catch((error: unknown) => console.error('Không khởi động lại được Messenger/Discord', error));
}

/** Main window only: brings signed-in Messenger and Discord accounts back at start-up, and again if the CLI restarts. */
export function startChatBackground() {
  const unsubscribe = subscribeLuminaEvents('chat-notify', showNotice, restore);
  restore();
  return unsubscribe;
}
