// Lumina-only AI permission per account (never sent to the platform). Default is read-only.
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const AI_ACCOUNT_PERMISSION_EVENT = 'lumina-ai-permission';
export const aiKey = (account: string) => 'lumina.ai.account.v1.' + account;
export const consentKey = (account: string) => 'lumina.ai.account.consent.v1.' + account;

export function policy(value: string | null) {
  // Legacy write permission only covered conversations explicitly enabled.
  return {
    write: value === 'write' || value === 'default-write',
    defaultOn: value === null || value === 'read' || value === 'default-write',
  };
}

export function storedValue(writable: boolean, enabled: boolean) {
  return writable ? (enabled ? 'default-write' : 'write') : enabled ? 'read' : 'manual-read';
}

/** Saves a read-only setting (no confirmation needed); writable is never set here. */
export function saveReadOnly(store: Store, account: string, enabled: boolean) {
  store.setItem(aiKey(account), storedValue(false, enabled));
}

/** Enables AI writing for exactly one account; call only after the user confirmed. */
export function grantWrite(store: Store, account: string, enabled: boolean, now = Date.now()) {
  store.setItem(aiKey(account), storedValue(true, enabled));
  try {
    store.setItem(consentKey(account), String(now));
  } catch {
    // The timestamp is display-only; the permission itself is already saved.
  }
}

export function consentAt(store: Store, account: string) {
  const value = Number(store.getItem(consentKey(account)));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Restrictions on automatic replies, independent of the conversation's selected mode. */
export function aiReplyRestrictions(accountWrite: boolean, accountReadOnly: boolean, threadReadOnly: boolean) {
  const reasons: ('account-permission' | 'account-read-only' | 'thread-read-only')[] = [];
  if (!accountWrite) reasons.push('account-permission');
  if (accountReadOnly) reasons.push('account-read-only');
  if (threadReadOnly) reasons.push('thread-read-only');
  return reasons;
}
