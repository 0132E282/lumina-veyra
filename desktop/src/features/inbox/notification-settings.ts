import { invoke as cliInvoke } from '@/features/ai/cliBridge';
import { invoke, isTauri } from '@tauri-apps/api/core';

/** Quiet hours: no desktop notifications between `quietFrom` and `quietTo` ("HH:MM", local time; may cross midnight). `bubbles`: show a small chat bubble at the screen corner for a new message. */
export type NotificationSettings = {
  sound: boolean;
  doNotDisturb: boolean;
  preview: 'sender' | 'full' | 'hidden';
  quiet: boolean;
  quietFrom: string;
  quietTo: string;
  bubbles: boolean;
};
const KEY = 'lumina-notification-settings';
const DEFAULTS: NotificationSettings = {
  sound: true,
  doNotDisturb: false,
  preview: 'sender',
  quiet: false,
  quietFrom: '22:00',
  quietTo: '07:00',
  bubbles: true,
};
const clock = (value: unknown, fallback: string) =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

// Giờ yên lặng đã bỏ khỏi giao diện: luôn tắt, bỏ qua giá trị cũ đã lưu để không âm thầm chặn thông báo.
export function loadNotificationSettings(): NotificationSettings {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      sound: value?.sound !== false,
      doNotDisturb: value?.doNotDisturb === true,
      preview: value?.preview === 'full' || value?.preview === 'hidden' ? value.preview : DEFAULTS.preview,
      quiet: false,
      quietFrom: clock(value?.quietFrom, DEFAULTS.quietFrom),
      quietTo: clock(value?.quietTo, DEFAULTS.quietTo),
      bubbles: value?.bubbles !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

/** Saves the choice and hands it to the native side, which decides what a notification may show. */
export function applyNotificationSettings(settings: NotificationSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* Storage is optional. */
  }
  void configure(settings).catch(() => {});
}

// Lumina only. Keys are [channel:account, thread]. Zero means until manually restored.
const muteKey = 'lumina.chat.mutes.v1';
function loadMutes(): Map<string, number> {
  try {
    const entries = Object.entries<number>(JSON.parse(localStorage.getItem(muteKey) ?? '{}'));
    return new Map(entries.filter(([, end]) => Number.isSafeInteger(end) && (end === 0 || end > Date.now())));
  } catch {
    return new Map();
  }
}
let mutes = loadMutes();

export function muteUntil(scope: string) {
  const end = mutes.get(scope);
  return end === 0 || (end !== undefined && end > Date.now()) ? end : undefined;
}

export function chatMuted(account: string, thread: string) {
  return muteUntil(JSON.stringify([account, thread])) !== undefined;
}

// Lumina overrides keyed by channel:account. Missing fields use the shared defaults.
// `notifyScope` applies to groups / servers of Discord, Zalo and personal Messenger accounts: "all" = every message, "mentions" = only when mentioned (@).
// Unset = "mentions" (groups and servers only notify when tagged). One-to-one chats always notify.
export type NotifyScope = 'all' | 'mentions';
export type AccountNotice = Partial<Pick<NotificationSettings, 'sound' | 'preview'>> & { notifyScope?: NotifyScope };
const accountKey = 'lumina.notifications.accounts.v1';
// Only shared controls in Lumina Settings remain effective. Preserve legacy account entries on disk.
const sharedScopes = new Set(['discord', 'discord:personal', 'messenger', 'messenger:personal', 'zalo', 'mail', 'linkedin']);
const soundScopes = new Set(['discord', 'messenger', 'zalo', 'mail', 'linkedin']);
function sharedAccountSettings() {
  return Object.fromEntries(Object.entries(overrides())
    .filter(([key, value]) => soundScopes.has(key) && typeof value.sound === 'boolean')
    .map(([key, value]) => [key, { sound: value.sound }]));
}
function isConversationScope(scope: string) {
  try {
    const parts: unknown = JSON.parse(scope);
    return Array.isArray(parts) && parts.length === 2 && parts.every((part) => typeof part === 'string');
  } catch { return false; }
}

function overrides(): Record<string, AccountNotice> {
  try {
    const value = JSON.parse(localStorage.getItem(accountKey) ?? '{}');
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        // `allMessages` is the older Discord switch: keep its "all" meaning.
        const { sound, preview, notifyScope, allMessages } = (item ?? {}) as AccountNotice & { allMessages?: boolean };
        return [
          key,
          {
            sound: typeof sound === 'boolean' ? sound : undefined,
            preview: preview === 'hidden' || preview === 'sender' || preview === 'full' ? preview : undefined,
            notifyScope:
              notifyScope === 'all' || notifyScope === 'mentions'
                ? notifyScope
                : allMessages === true
                  ? 'all'
                  : undefined,
          },
        ];
      }),
    );
  } catch {
    return {};
  }
}
export function accountNotice(account: string): AccountNotice {
  return sharedScopes.has(account) ? { sound: overrides()[account]?.sound } : {};
}
export async function saveAccountNotice(account: string, value: AccountNotice) {
  const previous = overrides();
  localStorage.setItem(accountKey, JSON.stringify({ ...previous, [account]: { ...previous[account], ...value } }));
  try {
    await configure(loadNotificationSettings());
  } catch (error) {
    localStorage.setItem(accountKey, JSON.stringify(previous));
    throw error;
  }
}

// Lumina only: scopes the user switched off in Settings. A scope is a channel ("zalo"), a channel's personal
// accounts ("messenger:personal", "discord:personal") or one account ("messenger:personal:<id>"). Native checks it before showing.
const scopeKey = 'lumina.notifications.off-scopes.v1';
export function mutedScopes(): string[] {
  try {
    const value: string[] | null = JSON.parse(localStorage.getItem(scopeKey) ?? '[]');
    return Array.isArray(value) ? value.filter((scope) => typeof scope === 'string') : [];
  } catch {
    return [];
  }
}
export async function setScopeNotifications(scope: string, on: boolean) {
  const previous = mutedScopes();
  const next = on ? previous.filter((entry) => entry !== scope) : [...new Set([...previous, scope])];
  localStorage.setItem(scopeKey, JSON.stringify(next));
  try {
    await configure(loadNotificationSettings());
  } catch (error) {
    localStorage.setItem(scopeKey, JSON.stringify(previous));
    throw error;
  }
}

function configure(settings: NotificationSettings) {
  if (!isTauri()) return Promise.resolve();
  const native = {
    ...settings,
    mutedAccounts: [],
    accountSettings: sharedAccountSettings(),
    mutedScopes: mutedScopes().filter((scope) => sharedScopes.has(scope)),
    quietHours: settings.quiet
      ? { from: minutes(settings.quietFrom), to: minutes(settings.quietTo), offset: -new Date().getTimezoneOffset() }
      : null,
    mutedChats: Object.fromEntries([...mutes].filter(([scope]) => isConversationScope(scope) && scope.startsWith('["messenger:personal:'))),
  };
  // Messenger and Discord decide what is worth a notice inside the CLI: it needs the group scopes and muted chats too.
  chatNotify = { mutedChats: native.mutedChats, accountSettings: native.accountSettings };
  return Promise.all([invoke('notifications_configure', native), resendChatNotifySettings()]);
}

let chatNotify: Record<string, unknown> | null = null;

/** Also used when the CLI restarts. Nothing to send until the user changed a setting in this run, like the native side. */
export function resendChatNotifySettings(): Promise<unknown> {
  return chatNotify ? cliInvoke('social_notify_settings', chatNotify) : Promise.resolve();
}

export async function setMute(scope: string, until?: number) {
  const previous = mutes;
  const next = loadMutes();
  if (until === undefined) next.delete(scope);
  else next.set(scope, until);
  localStorage.setItem(muteKey, JSON.stringify(Object.fromEntries(next)));
  mutes = next;
  try {
    await configure(loadNotificationSettings());
  } catch (error) {
    mutes = previous;
    localStorage.setItem(muteKey, JSON.stringify(Object.fromEntries(previous)));
    throw error;
  }
}
