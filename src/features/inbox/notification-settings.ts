import { invoke, isTauri } from '@tauri-apps/api/core';

export type NotificationSettings = { sound: boolean; doNotDisturb: boolean; preview: 'sender' | 'full' | 'hidden' };
const KEY = 'lumina-notification-settings';
const DEFAULTS: NotificationSettings = { sound: true, doNotDisturb: false, preview: 'sender' };

export function loadNotificationSettings(): NotificationSettings {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { sound: value?.sound !== false, doNotDisturb: value?.doNotDisturb === true, preview: value?.preview === 'full' || value?.preview === 'hidden' ? value.preview : DEFAULTS.preview };
  } catch { return DEFAULTS; }
}

/** Saves the choice and hands it to the native side, which decides what a notification may show. */
export function applyNotificationSettings(settings: NotificationSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Storage is optional. */ }
  void configure(settings).catch(() => {});
}

// Lumina only. Keys are [channel:account, thread]. Zero means until manually restored.
const muteKey = 'lumina.chat.mutes.v1';
function loadMutes(): Map<string, number> {
  try {
    const entries = Object.entries<number>(JSON.parse(localStorage.getItem(muteKey) ?? '{}'));
    return new Map(entries.filter(([, end]) => Number.isSafeInteger(end) && (end === 0 || end > Date.now())));
  } catch { return new Map(); }
}
let mutes = loadMutes();

export function muteUntil(scope: string) {
  const end = mutes.get(scope);
  return end === 0 || (end !== undefined && end > Date.now()) ? end : undefined;
}

export function chatMuted(account: string, thread: string) {
  return muteUntil(JSON.stringify([account])) !== undefined || muteUntil(JSON.stringify([account, thread])) !== undefined;
}

// Lumina overrides keyed by channel:account. Missing fields use the shared defaults.
export type AccountNotice = Partial<Pick<NotificationSettings, 'sound' | 'preview'>>;
const accountKey = 'lumina.notifications.accounts.v1';
function overrides(): Record<string, AccountNotice> {
  try {
    const value = JSON.parse(localStorage.getItem(accountKey) ?? '{}');
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      const { sound, preview } = (item ?? {}) as AccountNotice;
      return [key, {
        sound: typeof sound === 'boolean' ? sound : undefined,
        preview: preview === 'hidden' || preview === 'sender' || preview === 'full' ? preview : undefined,
      }];
    }));
  } catch { return {}; }
}
export function accountNotice(account: string): AccountNotice {
  return overrides()[account] ?? {};
}
export async function saveAccountNotice(account: string, value: AccountNotice) {
  const previous = overrides();
  localStorage.setItem(accountKey, JSON.stringify({ ...previous, [account]: value }));
  try { await configure(loadNotificationSettings()); }
  catch (error) {
    localStorage.setItem(accountKey, JSON.stringify(previous));
    throw error;
  }
}

function configure(settings: NotificationSettings) {
  if (!isTauri()) return Promise.resolve();
  return invoke('notifications_configure', {
    ...settings, mutedAccounts: [], accountSettings: overrides(),
    mutedChats: Object.fromEntries([...mutes].filter(([scope]) => scope.startsWith('["messenger:personal:'))),
  });
}

export async function setMute(scope: string, until?: number) {
  const previous = mutes;
  const next = loadMutes();
  if (until === undefined) next.delete(scope);
  else next.set(scope, until);
  localStorage.setItem(muteKey, JSON.stringify(Object.fromEntries(next)));
  mutes = next;
  try { await configure(loadNotificationSettings()); }
  catch (error) {
    mutes = previous;
    localStorage.setItem(muteKey, JSON.stringify(Object.fromEntries(previous)));
    throw error;
  }
}
