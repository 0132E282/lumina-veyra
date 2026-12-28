import { createChannelPolling } from '@/features/inbox/channelPolling';
import { requestLuminaCli } from '@/features/ai/luminaCli';
import {
  isSessionExpiredError,
  sortConversations,
  sortMessages,
  threadKey,
  type LinkedInMessage,
} from '@/features/linkedin/helpers.mjs';
import type { JsonObject } from '@/shared/json';
import { createStore } from '@/store/createStore';
import { isTauri, invoke as tauriInvoke } from '@tauri-apps/api/core';

export type LinkedInAccount = { id: string; name: string };
export type LinkedInConversation = {
  id: string;
  participantId: string;
  participantName: string;
  snippet: string;
  updatedTime: number;
  unread: boolean;
};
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
const modelStore = createStore<Model>('linkedin', {
  accounts: [],
  accountsLoaded: false,
  conversations: {},
  messages: {},
  open: null,
  loadingKey: null,
  connecting: false,
  error: null,
  expired: {},
});
function update(patch: Partial<Model>) {
  modelStore.patch(patch);
}
export const useLinkedIn = () => modelStore.use();

function errorText<Thrown>(failure: Thrown): string {
  return !isTauri()
    ? DESKTOP_ONLY
    : typeof failure === 'string'
      ? failure
      : failure instanceof Error
        ? failure.message
        : 'Không thể sử dụng LinkedIn.';
}
// Messaging runs in the Lumina CLI; only the sign-in window is native (Tauri).
function call<T>(command: string, args: JsonObject = {}): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_ONLY));
  return requestLuminaCli(command, args) as Promise<T>;
}
const markExpired = (accountId: string, text: string) => {
  if (isSessionExpiredError(text)) update({ expired: { ...modelStore.get().expired, [accountId]: true } });
};
function clearExpired(accountId: string) {
  if (modelStore.get().expired[accountId]) {
    const { [accountId]: _r, ...rest } = modelStore.get().expired;
    update({ expired: rest });
  }
}

let accountsRequested = false;
export async function loadLinkedInAccounts() {
  if (accountsRequested) return;
  accountsRequested = true;
  if (!isTauri()) {
    update({ accountsLoaded: true });
    return;
  }
  try {
    update({ accounts: await call<LinkedInAccount[]>('linkedin_accounts'), accountsLoaded: true });
  } catch (error) {
    accountsRequested = false;
    update({ accountsLoaded: true, error: errorText(error) });
  }
}

/** The cookies only live in this call's arguments; they are never put in the store or logged. */
export function connectLinkedIn(liAt: string, jsessionid: string): Promise<boolean> {
  return connectWith(() =>
    call<LinkedInAccount>('linkedin_connect', { liAt: liAt.trim(), jsessionid: jsessionid.trim() }),
  );
}

/** Signs in on linkedin.com in a native window; the app reads the session cookies itself, so nothing is pasted. */
export function connectLinkedInInBrowser(): Promise<boolean> {
  return connectWith(() =>
    isTauri() ? tauriInvoke<LinkedInAccount>('linkedin_connect_browser') : Promise.reject(new Error(DESKTOP_ONLY)),
  );
}

async function connectWith(connect: () => Promise<LinkedInAccount>): Promise<boolean> {
  if (modelStore.get().connecting) return false;
  update({ connecting: true, error: null });
  try {
    const account = await connect();
    const { [account.id]: _stale, ...expired } = modelStore.get().expired;
    update({
      accounts: [
        ...modelStore.get().accounts.filter((item) => item.id !== account.id),
        { id: account.id, name: account.name },
      ],
      connecting: false,
      expired,
    });
    void refreshLinkedInConversations({ accountId: account.id, manual: true });
    return true;
  } catch (error) {
    update({ connecting: false });
    throw new Error(errorText(error));
  }
}

export async function forgetLinkedIn(accountId: string) {
  try {
    await call<void>('linkedin_forget', { accountId });
  } catch (error) {
    update({ error: errorText(error) });
    return;
  }
  const { [accountId]: _c, ...conversations } = modelStore.get().conversations;
  const { [accountId]: _e, ...expired } = modelStore.get().expired;
  const prefix = `${accountId}:`;
  const messages = Object.fromEntries(
    Object.entries(modelStore.get().messages).filter(([key]) => !key.startsWith(prefix)),
  );
  update({
    accounts: modelStore.get().accounts.filter((account) => account.id !== accountId),
    conversations,
    messages,
    expired,
    error: null,
    ...(modelStore.get().open?.accountId === accountId ? { open: null, loadingKey: null } : {}),
  });
}

const listBusy = new Set<string>();
export async function refreshLinkedInConversations(options: { manual?: boolean; accountId?: string } = {}) {
  const { accountId } = options;
  if (!accountId || listBusy.has(accountId)) return;
  if (modelStore.get().expired[accountId] && !options.manual) return;
  listBusy.add(accountId);
  try {
    const list = await call<LinkedInConversation[]>('linkedin_conversations', { accountId });
    if (options.manual) clearExpired(accountId);
    if (!modelStore.get().accounts.some((account) => account.id === accountId)) return;
    update({ conversations: { ...modelStore.get().conversations, [accountId]: sortConversations(list) }, error: null });
  } catch (error) {
    const text = errorText(error);
    markExpired(accountId, text);
    update({ error: text });
  } finally {
    listBusy.delete(accountId);
  }
}
export const refreshAllLinkedIn = (options: { manual?: boolean } = {}) =>
  Promise.all(
    modelStore.get().accounts.map((account) => refreshLinkedInConversations({ ...options, accountId: account.id })),
  ).then(() => undefined);

const messagesBusy = new Set<string>();
async function loadMessages(accountId: string, conversationId: string, quiet: boolean, manual = false) {
  const key = threadKey(accountId, conversationId);
  if (messagesBusy.has(key)) return;
  if (modelStore.get().expired[accountId] && !manual) return;
  messagesBusy.add(key);
  if (!quiet && !modelStore.get().messages[key]) update({ loadingKey: key });
  try {
    const list = await call<LinkedInMessage[]>('linkedin_messages', { accountId, conversationId });
    if (!modelStore.get().accounts.some((account) => account.id === accountId)) return;
    update({ messages: { ...modelStore.get().messages, [key]: sortMessages(list) }, error: null });
  } catch (error) {
    const text = errorText(error);
    markExpired(accountId, text);
    update({ error: text });
  } finally {
    messagesBusy.delete(key);
    if (modelStore.get().loadingKey === key) update({ loadingKey: null });
  }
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
  const withoutPending = () => (modelStore.get().messages[key] ?? []).filter((message) => message.id !== pendingId);
  const pending: LinkedInMessage = {
    id: pendingId,
    fromId: accountId,
    fromName: '',
    self: true,
    text: body,
    createdTime: Date.now(),
    attachments: [],
  };
  update({
    error: null,
    messages: { ...modelStore.get().messages, [key]: [...(modelStore.get().messages[key] ?? []), pending] },
  });
  try {
    await call<{ messageId: string }>('linkedin_send', { accountId, conversationId, text: body });
    update({ messages: { ...modelStore.get().messages, [key]: withoutPending() } });
    sending = false;
    void loadMessages(accountId, conversationId, true, true);
    void refreshLinkedInConversations({ accountId, manual: true });
    return true;
  } catch (error) {
    const text = errorText(error);
    markExpired(accountId, text);
    update({ error: text, messages: { ...modelStore.get().messages, [key]: withoutPending() } });
    return false;
  } finally {
    sending = false;
  }
}

// Polling runs only while at least one controller consumer is mounted (reference counted). Overlap is prevented by the busy sets.
/** Returns the release function. */
export const acquireLinkedInPolling = createChannelPolling({
  listMs: LIST_MS,
  openMs: OPEN_MS,
  refreshList: refreshAllLinkedIn,
  refreshOpen: function refreshOpenMessages() {
    const option = modelStore.get().open;
    if (option) void loadMessages(option.accountId, option.conversationId, true);
  },
});
