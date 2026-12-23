import { useSyncExternalStore } from 'react';
import { invoke as tauriInvoke, isTauri } from '@tauri-apps/api/core';
import { isSessionExpiredError, sortConversations, sortMessages, threadKey, type LinkedInMessage } from '@/features/linkedin/helpers.mjs';

export type LinkedInAccount = { id: string; name: string };
export type LinkedInConversation = { id: string; participantId: string; participantName: string; snippet: string; updatedTime: number; unread: boolean };
export type { LinkedInMessage };

type Model = {
  accounts: LinkedInAccount[];
  accountsLoaded: boolean;
  conversations: Record<string, LinkedInConversation[]>;
  messages: Record<string, LinkedInMessage[]>; // key: `${accountId}:${conversationId}`
  open: { accountId: string; conversationId: string } | null;
  loadingKey: string | null;
  connecting: boolean;
  error: string | null;
  /** Accounts whose session LinkedIn rejected: polling is paused until the user refreshes manually. */
  expired: Record<string, true>;
};

const LIST_MS = 30_000;
const OPEN_MS = 10_000;
const DESKTOP_ONLY = 'Kết nối LinkedIn cần ứng dụng Lumina desktop.';
let model: Model = { accounts: [], accountsLoaded: false, conversations: {}, messages: {}, open: null, loadingKey: null, connecting: false, error: null, expired: {} };
const subscribers = new Set<() => void>();
function update(patch: Partial<Model>) { model = { ...model, ...patch }; subscribers.forEach((fn) => fn()); }
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };
export const useLinkedIn = () => useSyncExternalStore(subscribe, () => model);

const errorText = (e: unknown) => !isTauri() ? DESKTOP_ONLY : typeof e === 'string' ? e : e instanceof Error ? e.message : 'Không thể sử dụng LinkedIn.';
function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_ONLY));
  return tauriInvoke<T>(command, args);
}
const markExpired = (accountId: string, text: string) => { if (isSessionExpiredError(text)) update({ expired: { ...model.expired, [accountId]: true } }); };
function clearExpired(accountId: string) { if (model.expired[accountId]) { const { [accountId]: _r, ...rest } = model.expired; update({ expired: rest }); } }

let accountsRequested = false;
export async function loadLinkedInAccounts() {
  if (accountsRequested) return;
  accountsRequested = true;
  if (!isTauri()) { update({ accountsLoaded: true }); return; }
  try { update({ accounts: await call<LinkedInAccount[]>('linkedin_accounts'), accountsLoaded: true }); }
  catch (e) { accountsRequested = false; update({ accountsLoaded: true, error: errorText(e) }); }
}

/** The cookies only live in this call's arguments; they are never put in the store or logged. */
export function connectLinkedIn(liAt: string, jsessionid: string): Promise<boolean> {
  return connectWith(() => call<LinkedInAccount>('linkedin_connect', { liAt: liAt.trim(), jsessionid: jsessionid.trim() }));
}

/** Signs in on linkedin.com in a native window; the app reads the session cookies itself, so nothing is pasted. */
export function connectLinkedInInBrowser(): Promise<boolean> {
  return connectWith(() => call<LinkedInAccount>('linkedin_connect_browser'));
}

async function connectWith(connect: () => Promise<LinkedInAccount>): Promise<boolean> {
  if (model.connecting) return false;
  update({ connecting: true, error: null });
  try {
    const account = await connect();
    const { [account.id]: _stale, ...expired } = model.expired;
    update({ accounts: [...model.accounts.filter((a) => a.id !== account.id), { id: account.id, name: account.name }], connecting: false, expired });
    void refreshLinkedInConversations({ accountId: account.id, manual: true });
    return true;
  } catch (e) { update({ connecting: false }); throw new Error(errorText(e)); }
}

export async function forgetLinkedIn(accountId: string) {
  try { await call<void>('linkedin_forget', { accountId }); }
  catch (e) { update({ error: errorText(e) }); return; }
  const { [accountId]: _c, ...conversations } = model.conversations;
  const { [accountId]: _e, ...expired } = model.expired;
  const prefix = `${accountId}:`;
  const messages = Object.fromEntries(Object.entries(model.messages).filter(([key]) => !key.startsWith(prefix)));
  update({ accounts: model.accounts.filter((a) => a.id !== accountId), conversations, messages, expired, error: null, ...(model.open?.accountId === accountId ? { open: null, loadingKey: null } : {}) });
}

const listBusy = new Set<string>();
export async function refreshLinkedInConversations(options: { manual?: boolean; accountId?: string } = {}) {
  const { accountId } = options;
  if (!accountId || listBusy.has(accountId)) return;
  if (model.expired[accountId] && !options.manual) return;
  listBusy.add(accountId);
  try {
    const list = await call<LinkedInConversation[]>('linkedin_conversations', { accountId });
    if (options.manual) clearExpired(accountId);
    if (!model.accounts.some((a) => a.id === accountId)) return;
    update({ conversations: { ...model.conversations, [accountId]: sortConversations(list) }, error: null });
  } catch (e) {
    const text = errorText(e);
    markExpired(accountId, text);
    update({ error: text });
  } finally { listBusy.delete(accountId); }
}
export const refreshAllLinkedIn = (options: { manual?: boolean } = {}) => Promise.all(model.accounts.map((a) => refreshLinkedInConversations({ ...options, accountId: a.id }))).then(() => undefined);

const messagesBusy = new Set<string>();
async function loadMessages(accountId: string, conversationId: string, quiet: boolean, manual = false) {
  const key = threadKey(accountId, conversationId);
  if (messagesBusy.has(key)) return;
  if (model.expired[accountId] && !manual) return;
  messagesBusy.add(key);
  if (!quiet && !model.messages[key]) update({ loadingKey: key });
  try {
    const list = await call<LinkedInMessage[]>('linkedin_messages', { accountId, conversationId });
    if (!model.accounts.some((a) => a.id === accountId)) return;
    update({ messages: { ...model.messages, [key]: sortMessages(list) }, error: null });
  } catch (e) {
    const text = errorText(e);
    markExpired(accountId, text);
    update({ error: text });
  } finally { messagesBusy.delete(key); if (model.loadingKey === key) update({ loadingKey: null }); }
}

export async function openLinkedInConversation(accountId: string, conversationId: string) {
  update({ open: { accountId, conversationId }, error: null });
  await loadMessages(accountId, conversationId, false, true);
}

let sending = false;
export async function sendLinkedInText(accountId: string, conversationId: string, text: string): Promise<boolean> {
  const body = text.trim();
  if (!body || sending) return false;
  sending = true;
  const key = threadKey(accountId, conversationId);
  const pendingId = `pending-${Date.now()}`;
  const withoutPending = () => (model.messages[key] ?? []).filter((m) => m.id !== pendingId);
  const pending: LinkedInMessage = { id: pendingId, fromId: accountId, fromName: '', self: true, text: body, createdTime: Date.now(), attachments: [] };
  update({ error: null, messages: { ...model.messages, [key]: [...(model.messages[key] ?? []), pending] } });
  try {
    await call<{ messageId: string }>('linkedin_send', { accountId, conversationId, text: body });
    update({ messages: { ...model.messages, [key]: withoutPending() } });
    sending = false;
    void loadMessages(accountId, conversationId, true, true);
    void refreshLinkedInConversations({ accountId, manual: true });
    return true;
  } catch (e) {
    const text = errorText(e);
    markExpired(accountId, text);
    update({ error: text, messages: { ...model.messages, [key]: withoutPending() } });
    return false;
  } finally { sending = false; }
}

// Polling runs only while at least one controller consumer is mounted (reference counted). Overlap is prevented by the busy sets.
let consumers = 0;
let timers: ReturnType<typeof setInterval>[] = [];
function stopTimers() { timers.forEach(clearInterval); timers = []; }
function startTimers() {
  stopTimers();
  void refreshAllLinkedIn();
  timers = [
    setInterval(() => { if (!document.hidden) void refreshAllLinkedIn(); }, LIST_MS),
    setInterval(() => { const o = model.open; if (!document.hidden && o) void loadMessages(o.accountId, o.conversationId, true); }, OPEN_MS),
  ];
}
/** Returns the release function. */
export function acquireLinkedInPolling(): () => void {
  consumers += 1;
  if (consumers === 1) startTimers();
  let released = false;
  return () => { if (released) return; released = true; consumers -= 1; if (consumers === 0) stopTimers(); };
}
