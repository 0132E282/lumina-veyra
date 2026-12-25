/** Mục tiêu của thẻ thông báo tin mới: bấm vào thì mở đúng hội thoại (kênh, tài khoản, hội thoại). */
export const OPEN_CONVERSATION_EVENT = 'open-conversation';
export const NOTIFICATION_CHANNELS = ['zalo', 'messenger', 'discord', 'linkedin', 'mail'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export type OpenConversationTarget = {
  channel: NotificationChannel;
  accountId: string;
  threadId: string;
  group?: boolean;
};

const ID = /^[A-Za-z0-9_:@.\-|]{1,160}$/;

/** Kiểm tra dữ liệu nhận từ sự kiện; trả về null khi thiếu hoặc lạ. */
export function parseOpenTarget(value: unknown): OpenConversationTarget | null {
  if (!value || typeof value !== 'object') return null;
  const { channel, accountId, threadId, group } = value as Record<string, unknown>;
  if (!NOTIFICATION_CHANNELS.includes(channel as NotificationChannel)) return null;
  if (typeof accountId !== 'string' || !ID.test(accountId) || typeof threadId !== 'string' || !ID.test(threadId))
    return null;
  return { channel: channel as NotificationChannel, accountId, threadId, ...(group === true ? { group: true } : {}) };
}

export type OpenAction =
  | { kind: 'zalo'; accountId: string; key: string }
  | { kind: 'external'; channel: Exclude<NotificationChannel, 'zalo'>; accountId: string; threadId: string };

/** Hành động mở hội thoại: Zalo chọn hàng theo khóa "user:/group:<id>" của tài khoản; kênh khác đặt focus trong danh sách của kênh. */
export function openAction(target: OpenConversationTarget): OpenAction {
  if (target.channel === 'zalo')
    return { kind: 'zalo', accountId: target.accountId, key: `${target.group ? 'group' : 'user'}:${target.threadId}` };
  return { kind: 'external', channel: target.channel, accountId: target.accountId, threadId: target.threadId };
}
