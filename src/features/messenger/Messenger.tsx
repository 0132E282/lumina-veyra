import { useSyncExternalStore } from 'react';
import { invoke as tauriInvoke, isTauri } from '@tauri-apps/api/core';
import { createChannelPolling } from '@/features/inbox/channelPolling';
import { DESKTOP_REQUIRED } from '@/features/zalo/desktop-only.mjs';
import { isInvalidTokenError, mergeMessages, replyWindow, sortConversations, type MessengerMessage } from '@/features/messenger/helpers.mjs';
import type { JsonObject } from '@/shared/json';

export type MessengerAccount = { id: string; name: string };
export type MessengerConversation = { id: string; participantId: string; participantName: string; snippet: string; updatedTime: number; unreadCount: number | null };
export type { MessengerMessage };

type Model = {
  accounts: MessengerAccount[];
  accountsLoaded: boolean;
  selectedAccountId: string | null;
  conversations: Record<string, MessengerConversation[]>;
  messages: Record<string, MessengerMessage[]>; // key: `${pageId}|${conversationId}`
  openConversationId: string | null;
  loadingList: boolean;
  loadingMessages: boolean;
  sending: boolean;
  connecting: boolean;
  error: string | null;
  /** Pages whose token Meta rejected: polling is paused until the user refreshes manually. */
  invalid: Record<string, true>;
};

const LIST_MS = 20_000;
const OPEN_MS = 8_000;
let model: Model = { accounts: [], accountsLoaded: false, selectedAccountId: null, conversations: {}, messages: {}, openConversationId: null, loadingList: false, loadingMessages: false, sending: false, connecting: false, error: null, invalid: {} };
const subscribers = new Set<() => void>();
function update(patch: Partial<Model>) { model = { ...model, ...patch }; subscribers.forEach((fn) => fn()); }
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };
export const getMessengerSnapshot = () => model;
export const useMessenger = () => useSyncExternalStore(subscribe, () => model);

function errorText<Thrown>(failure: Thrown): string {
  return !isTauri() ? DESKTOP_REQUIRED : typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : 'Không thể sử dụng Messenger.';
}
function call<T>(command: string, args?: JsonObject): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_REQUIRED));
  return tauriInvoke<T>(command, args);
}
const msgKey = (pageId: string, conversationId: string) => `${pageId}|${conversationId}`;
const markInvalid = (pageId: string, text: string) => { if (isInvalidTokenError(text)) update({ invalid: { ...model.invalid, [pageId]: true } }); };
function clearInvalid(pageId: string) { if (model.invalid[pageId]) { const { [pageId]: _removed, ...rest } = model.invalid; update({ invalid: rest }); } }

export async function loadMessengerAccounts() {
  if (!isTauri()) { update({ accountsLoaded: true }); return; }
  try {
    const accounts = await call<MessengerAccount[]>('messenger_accounts');
    const keep = accounts.some((account) => account.id === model.selectedAccountId);
    update({ accounts, accountsLoaded: true, selectedAccountId: keep ? model.selectedAccountId : accounts[0]?.id ?? null });
  } catch (error) { update({ accountsLoaded: true, error: errorText(error) }); }
}

/** The token only lives in this call's arguments; it is never put in the store. */
export async function connectMessengerPage(pageId: string, token: string): Promise<boolean> {
  if (model.connecting) return false;
  update({ connecting: true, error: null });
  try {
    const page = await call<MessengerAccount>('messenger_connect', { pageId: pageId.trim(), accessToken: token.trim() });
    const accounts = [...model.accounts.filter((account) => account.id !== page.id), page];
    const { [page.id]: _stale, ...invalid } = model.invalid;
    update({ accounts, selectedAccountId: page.id, openConversationId: null, connecting: false, invalid });
    void refreshConversations();
    return true;
  } catch (error) { update({ connecting: false }); throw new Error(errorText(error)); }
}

export async function forgetMessengerPage(id: string) {
  try { await call<void>('messenger_forget', { pageId: id }); }
  catch (error) { update({ error: errorText(error) }); return; }
  const accounts = model.accounts.filter((account) => account.id !== id);
  const { [id]: _c, ...conversations } = model.conversations;
  const { [id]: _i, ...invalid } = model.invalid;
  const prefix = `${id}|`;
  const messages = Object.fromEntries(Object.entries(model.messages).filter(([key]) => !key.startsWith(prefix)));
  const wasSelected = model.selectedAccountId === id;
  update({ accounts, conversations, messages, invalid, error: null, ...(wasSelected ? { selectedAccountId: accounts[0]?.id ?? null, openConversationId: null } : {}) });
}

export function selectMessengerAccount(id: string) {
  if (id === model.selectedAccountId) return;
  update({ selectedAccountId: id, openConversationId: null, error: null });
  void refreshConversations();
}

const listBusy = new Set<string>();
export async function refreshConversations(options: { manual?: boolean; pageId?: string } = {}) {
  const pageId = options.pageId ?? model.selectedAccountId;
  if (!pageId || listBusy.has(pageId)) return;
  if (model.invalid[pageId] && !options.manual) return;
  listBusy.add(pageId);
  const first = !model.conversations[pageId];
  if (first) update({ loadingList: true });
  try {
    const list = await call<MessengerConversation[]>('messenger_conversations', { pageId });
    if (options.manual) clearInvalid(pageId);
    if (!model.accounts.some((account) => account.id === pageId)) { update({ loadingList: false }); return; }
    update({ conversations: { ...model.conversations, [pageId]: sortConversations(list) }, loadingList: false, error: null });
  } catch (error) {
    const text = errorText(error);
    markInvalid(pageId, text);
    update({ loadingList: false, error: text });
  } finally { listBusy.delete(pageId); }
}

export async function refreshAllConversations(options: { manual?: boolean } = {}) {
  await Promise.all(model.accounts.map((account) => refreshConversations({ ...options, pageId: account.id })));
}

let messagesBusy = false;
async function loadOpenMessages(pageId: string, conversationId: string, quiet: boolean) {
  if (messagesBusy) return;
  messagesBusy = true;
  const key = msgKey(pageId, conversationId);
  if (!quiet && !model.messages[key]) update({ loadingMessages: true });
  try {
    const list = await call<MessengerMessage[]>('messenger_messages', { pageId, conversationId });
    update({ messages: { ...model.messages, [key]: mergeMessages([], list) }, loadingMessages: false, error: null });
  } catch (error) {
    const text = errorText(error);
    markInvalid(pageId, text);
    update({ loadingMessages: false, error: text });
  } finally { messagesBusy = false; }
}

export async function openMessengerConversation(id: string, accountId?: string) {
  const pageId = accountId ?? model.selectedAccountId;
  if (!pageId) return;
  update({ openConversationId: id, selectedAccountId: pageId, error: null });
  messagesBusy = false; // a request for the previous conversation must not block this one
  await loadOpenMessages(pageId, id, false);
}

export async function sendMessengerText(conversation: MessengerConversation, text: string, accountId?: string): Promise<boolean> {
  const pageId = accountId ?? model.selectedAccountId;
  const body = text.trim();
  if (!pageId || !body || model.sending) return false;
  const key = msgKey(pageId, conversation.id);
  if (!replyWindow(model.messages[key] ?? [], Date.now()).open) { update({ error: 'Đã quá 24 giờ kể từ tin cuối của khách; chưa thể trả lời.' }); return false; }
  const withoutPending = (id: string) => (model.messages[key] ?? []).filter((message) => message.id !== id);
  const pendingId = `pending-${Date.now()}`;
  const pending: MessengerMessage = { id: pendingId, fromId: pageId, fromName: '', self: true, text: body, createdTime: Date.now(), attachments: [] };
  update({ sending: true, error: null, messages: { ...model.messages, [key]: mergeMessages(model.messages[key] ?? [], [pending]) } });
  try {
    const { messageId } = await call<{ messageId: string }>('messenger_send', { pageId, recipientId: conversation.participantId, text: body });
    const sent: MessengerMessage = { ...pending, id: messageId };
    update({ sending: false, messages: { ...model.messages, [key]: mergeMessages(withoutPending(pendingId), [sent]) } });
    messagesBusy = false;
    void loadOpenMessages(pageId, conversation.id, true);
    void refreshConversations({ pageId });
    return true;
  } catch (error) { update({ sending: false, error: errorText(error), messages: { ...model.messages, [key]: withoutPending(pendingId) } }); return false; }
}

// Polling runs only while the Messenger view is mounted. Overlap is prevented by the busy flags above.
const acquirePolling = createChannelPolling({
  listMs: LIST_MS,
  openMs: OPEN_MS,
  refreshList: refreshAllConversations,
  refreshOpen: function refreshOpenMessages() {
    const pageId = model.selectedAccountId;
    const id = model.openConversationId;
    if (!pageId || !id || model.invalid[pageId]) return;
    void loadOpenMessages(pageId, id, true);
  },
});
let releasePolling: (() => void) | undefined;
export function stopMessengerPolling() { releasePolling?.(); releasePolling = undefined; }
export function startMessengerPolling() { stopMessengerPolling(); releasePolling = acquirePolling(); }
/** The inbox calls this with true while the Messenger channel is on screen and false when it is left. */
let active = false;
export function setMessengerActive(next: boolean) {
  active = next;
  if (!next) { stopMessengerPolling(); return; }
  // Accounts first, so the first list refresh already has a page to query.
  void loadMessengerAccounts().then(() => { if (active) startMessengerPolling(); });
}
