import { appConfig } from '../../shared/config.ts';
import {
  sortConversations,
  sortMessages,
  threadKey,
  type DiscordConversation,
  type DiscordMessage,
} from '@/features/discord/helpers.mjs';
import { createChannelPolling } from '@/features/inbox/channelPolling';
import { createStore } from '@/store/createStore';
import { invoke as cliInvoke, listen } from '@/shared/cliBridge';
import { isTauri } from '@tauri-apps/api/core';

// Source of truth is Discord: accounts, channels and messages are only mirrored here.
// Only personal accounts exist: each is read from the signed-in Discord web page in that account's own window (no token).
// An account's id is its native slot id (32 hex), so every account stays apart.
export type DiscordAccount = { id: string; name: string; avatar?: string };
export type DiscordSlot = { slot: string; name: string; avatar?: string | null; connected: boolean };
export type { DiscordConversation, DiscordMessage };

type Model = {
  accounts: DiscordAccount[];
  /** Every account window the native side knows, signed in or not (the settings page manages these). */
  slots: DiscordSlot[];
  accountsLoaded: boolean;
  conversations: Record<string, DiscordConversation[]>;
  messages: Record<string, DiscordMessage[]>; // key: `${accountId}:${conversationId}`
  typing: Record<string, string>; // who is writing now, as the page words it; same key
  members: Record<
    string,
    {
      name: string;
      group: string;
      color?: string;
      status?: string;
      badge?: string;
      note?: string;
      avatar?: string | null;
    }[]
  >; // the page's member list of a server channel; same key
  open: { accountId: string; conversationId: string } | null;
  loadingKey: string | null;
  error: string | null;
};

const PERSONAL_NAME = 'Discord cá nhân';
const DESKTOP_ONLY = 'Kết nối Discord cần ứng dụng Lumina desktop.';
const modelStore = createStore<Model>('discord', {
  accounts: [],
  slots: [],
  accountsLoaded: false,
  conversations: {},
  messages: {},
  typing: {},
  members: {},
  open: null,
  loadingKey: null,
  error: null,
});
function update(patch: Partial<Model>) {
  modelStore.patch(patch);
}
export const useDiscord = () => modelStore.use();

function errorText<Failure>(failure: Failure): string {
  if (!isTauri()) return DESKTOP_ONLY;
  return typeof failure === 'string'
    ? failure
    : failure instanceof Error
      ? failure.message
      : 'Không thể sử dụng Discord.';
}
function call<T>(command: string, args?: Record<string, string | boolean | null>): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_ONLY));
  return cliInvoke<T>(command, args);
}
const isKnown = (accountId: string) => modelStore.get().accounts.some((account) => account.id === accountId);
function failed(text: string) {
  update({ error: text });
}

/** The cached data of accounts that are gone (signed out), as a model patch. */
function withoutAccounts(accountIds: string[]): Partial<Model> {
  const gone = new Set(accountIds);
  const keep = <Value,>(source: Record<string, Value>) =>
    Object.fromEntries(Object.entries(source).filter(([key]) => !gone.has(key)));
  const messages = Object.fromEntries(
    Object.entries(modelStore.get().messages).filter(([key]) => !gone.has(key.split(':')[0] ?? '')),
  );
  const typing = Object.fromEntries(
    Object.entries(modelStore.get().typing).filter(([key]) => !gone.has(key.split(':')[0] ?? '')),
  );
  const members = Object.fromEntries(
    Object.entries(modelStore.get().members).filter(([key]) => !gone.has(key.split(':')[0] ?? '')),
  );
  return {
    conversations: keep(modelStore.get().conversations),
    messages,
    typing,
    members,
    ...(modelStore.get().open && gone.has(modelStore.get().open!.accountId) ? { open: null, loadingKey: null } : {}),
  };
}

let accountsRequested = false;
export async function loadDiscordAccounts() {
  if (accountsRequested) return;
  accountsRequested = true;
  if (!isTauri()) {
    update({ accountsLoaded: true });
    return;
  }
  listenPersonal();
  await syncPersonalAccounts();
  update({ accountsLoaded: true });
}

function connectedAccounts(slots: DiscordSlot[]) {
  return slots
    .filter((slot) => slot.connected)
    .map((slot): DiscordAccount => ({
      id: slot.slot,
      name: slot.name || PERSONAL_NAME,
      ...(slot.avatar ? { avatar: slot.avatar } : {}),
    }));
}

function sameAccountSlots(slots: DiscordSlot[], current: DiscordSlot[]) {
  return (
    current.length === slots.length &&
    current.every(
      (slot, index) =>
        slot.slot === slots[index]?.slot &&
        slot.name === slots[index]?.name &&
        slot.avatar === slots[index]?.avatar &&
        slot.connected === slots[index]?.connected,
    )
  );
}

/** Personal accounts are signed-in windows the native side owns: list the ones that are signed in now, and drop the data of the ones that left. */
function applyPersonalAccounts(slots: DiscordSlot[]) {
  const personal = connectedAccounts(slots);
  const previous = modelStore.get().accounts;
  const sameSlots = sameAccountSlots(slots, modelStore.get().slots);
  if (
    previous.length === personal.length &&
    previous.every(
      (account, index) =>
        account.id === personal[index]?.id &&
        account.name === personal[index]?.name &&
        account.avatar === personal[index]?.avatar,
    )
  ) {
    if (!sameSlots) update({ slots });
    return;
  }
  const ids = new Set(personal.map((entry) => entry.id));
  const gone = previous.flatMap((account) => (ids.has(account.id) ? [] : [account.id]));
  update({ ...withoutAccounts(gone), slots, accounts: personal });
}

let personalBusy = false;
let personalAgain = false;
export async function syncPersonalAccounts() {
  if (!isTauri()) return;
  if (personalBusy) {
    personalAgain = true;
    return;
  }
  personalBusy = true;
  try {
    do {
      personalAgain = false;
      applyPersonalAccounts(await call<DiscordSlot[]>('discord_personal_accounts'));
      // Reading the native snapshot is local and cheap, so every change the page reports refreshes the lists and the open chat at once.
      const open = modelStore.get().open;
      void loadGuildChannels();
      await Promise.all([
        ...modelStore
          .get()
          .accounts.map((account) => refreshDiscordConversations({ manual: true, accountId: account.id })),
        open && isKnown(open.accountId) ? loadMessages(open.accountId, open.conversationId, true) : Promise.resolve(),
      ]);
    } while (personalAgain);
  } catch (failure) {
    update({ error: errorText(failure) });
  } finally {
    personalBusy = false;
  }
}

let personalListening = false;
function listenPersonal() {
  if (personalListening || !isTauri()) return;
  personalListening = true;
  const resync = () => {
    void syncPersonalAccounts();
  };
  void listen('discord-personal', resync);
  void listen('discord-personal-logout', resync);
}

/** Opens (or shows again) the account's own browser on discord.com so the user signs in there; the app never sees the password. */
export async function openDiscordPersonal(slot?: string): Promise<void> {
  try {
    await call<string>('open_discord_personal', { slot: slot ?? null });
  } catch (failure) {
    throw new Error(errorText(failure));
  }
}

/** An account is signed out by closing its browser and deleting its profile; the other accounts are not touched. */
export async function forgetDiscord(accountId: string) {
  try {
    await call<void>('logout_discord_personal', { slot: accountId });
  } catch (failure) {
    const message = errorText(failure);
    update({ error: message });
    throw new Error(message);
  }
  update({
    ...withoutAccounts([accountId]),
    slots: modelStore.get().slots.filter((slot) => slot.slot !== accountId),
    accounts: modelStore.get().accounts.filter((account) => account.id !== accountId),
    error: null,
  });
}

// A server's channels are only read while the account's page shows that server, so each unread server is shown once, one after another.
// Skipped while the account has an open chat (the page is busy showing it); the next sync tries again.
let guildsBusy = false;
const guildsTried = new Set<string>(); // a server with no readable channel is not retried on every sync
async function loadGuildChannels() {
  if (guildsBusy) return;
  guildsBusy = true;
  try {
    for (const account of modelStore.get().accounts) {
      if (modelStore.get().open?.accountId === account.id) continue;
      const guilds = await call<{ id: string; loaded: boolean }[]>('discord_personal_guilds', { slot: account.id });
      let opened = false;
      for (const guild of guilds) {
        const attempt = `${account.id}:${guild.id}`;
        if (
          guild.loaded ||
          guildsTried.has(attempt) ||
          !isKnown(account.id) ||
          modelStore.get().open?.accountId === account.id
        )
          continue;
        guildsTried.add(attempt);
        await call<void>('discord_personal_open_guild', { slot: account.id, guildId: guild.id });
        opened = true;
      }
      if (opened) await refreshDiscordConversations({ manual: true, accountId: account.id });
    }
  } catch {
    /* the lists keep what is already known; the next sync tries again */
  } finally {
    guildsBusy = false;
  }
}

const listBusy = new Set<string>();
export async function refreshDiscordConversations(options: { manual?: boolean; accountId?: string } = {}) {
  const { accountId } = options;
  if (!accountId || listBusy.has(accountId)) return;
  listBusy.add(accountId);
  try {
    const list = await call<DiscordConversation[]>('discord_personal_conversations', { slot: accountId });
    if (!isKnown(accountId)) return;
    update({ conversations: { ...modelStore.get().conversations, [accountId]: sortConversations(list) }, error: null });
  } catch (failure) {
    failed(errorText(failure));
  } finally {
    listBusy.delete(accountId);
  }
}
export const refreshAllDiscord = (options: { manual?: boolean } = {}) =>
  Promise.all(
    modelStore.get().accounts.map((account) => refreshDiscordConversations({ ...options, accountId: account.id })),
  ).then(() => {});

const messagesBusy = new Set<string>();
function beginMessageLoad(key: string, quiet: boolean) {
  messagesBusy.add(key);
  if (!quiet && !modelStore.get().messages[key]) update({ loadingKey: key });
}

function finishMessageLoad(key: string) {
  messagesBusy.delete(key);
  if (modelStore.get().loadingKey === key) update({ loadingKey: null });
}

async function loadMessages(accountId: string, conversationId: string, quiet: boolean, retries = 0): Promise<void> {
  const key = threadKey(accountId, conversationId);
  if (messagesBusy.has(key)) return;
  beginMessageLoad(key, quiet);
  try {
    // The page may still be switching conversations: keep what is shown until it reports this one.
    const chat = await call<{
      pending: boolean;
      messages: DiscordMessage[];
      typing?: string;
      members?: {
        name: string;
        group: string;
        color?: string;
        status?: string;
        badge?: string;
        note?: string;
        avatar?: string | null;
      }[];
    }>('discord_personal_messages', { slot: accountId, channelId: conversationId, activate: true });
    const list = chat.pending ? null : chat.messages;
    if (!isKnown(accountId)) return;
    // The page is still switching conversations: ask again shortly (while this one is open) instead of giving up with an empty list.
    if (
      !list &&
      modelStore.get().open?.accountId === accountId &&
      modelStore.get().open?.conversationId === conversationId &&
      retries < 8
    ) {
      messagesBusy.delete(key);
      await new Promise((resolve) => setTimeout(resolve, 600));
      return loadMessages(accountId, conversationId, quiet, retries + 1);
    }
    if (list)
      update({
        messages: { ...modelStore.get().messages, [key]: sortMessages(list) },
        typing: { ...modelStore.get().typing, [key]: chat.typing ?? '' },
        members: { ...modelStore.get().members, [key]: chat.members ?? [] },
        error: null,
      });
  } catch (failure) {
    failed(errorText(failure));
  } finally {
    finishMessageLoad(key);
  }
}

export async function openDiscordConversation(accountId: string, conversationId: string) {
  update({ open: { accountId, conversationId }, error: null });
  await loadMessages(accountId, conversationId, false);
}

let sending = false;
const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Không đọc được tệp.'));
    reader.readAsDataURL(file);
  });

export async function sendDiscordFile(accountId: string, conversationId: string, file: File): Promise<boolean> {
  if (sending) return false;
  sending = true;
  try {
    await call<{ accepted: boolean }>('discord_personal_send_file', {
      slot: accountId,
      channelId: conversationId,
      name: file.name,
      mime: file.type || 'application/octet-stream',
      dataBase64: await fileToBase64(file),
    });
    sending = false;
    void loadMessages(accountId, conversationId, true);
    return true;
  } catch (failure) {
    failed(errorText(failure));
    return false;
  } finally {
    sending = false;
  }
}

export async function editDiscordMessage(
  accountId: string,
  conversationId: string,
  messageId: string,
  text: string,
): Promise<boolean> {
  try {
    await call<{ accepted: boolean }>('discord_personal_edit', {
      slot: accountId,
      channelId: conversationId,
      messageId,
      text,
    });
    void loadMessages(accountId, conversationId, true);
    return true;
  } catch (failure) {
    failed(errorText(failure));
    return false;
  }
}

export async function deleteDiscordMessage(
  accountId: string,
  conversationId: string,
  messageId: string,
): Promise<boolean> {
  try {
    await call<{ accepted: boolean }>('discord_personal_delete', {
      slot: accountId,
      channelId: conversationId,
      messageId,
    });
    void loadMessages(accountId, conversationId, true);
    return true;
  } catch {
    // The caller shows a short notice; the raw service error is not exposed.
    return false;
  }
}

export async function reactDiscordMessage(
  accountId: string,
  conversationId: string,
  messageId: string,
  emoji: string,
): Promise<boolean> {
  try {
    await call<{ accepted: boolean }>('discord_personal_react', {
      slot: accountId,
      channelId: conversationId,
      messageId,
      emoji,
    });
    void loadMessages(accountId, conversationId, true);
    return true;
  } catch (failure) {
    failed(errorText(failure));
    return false;
  }
}

export type DiscordPin = {
  id: string;
  sender: string;
  text: string;
  mentions?: string[];
  avatar?: string | null;
  images?: string[];
  createdTime: number;
};

export async function loadDiscordPins(accountId: string, conversationId: string): Promise<DiscordPin[]> {
  return call<DiscordPin[]>('discord_personal_pins', { slot: accountId, channelId: conversationId });
}

export async function sendDiscordText(accountId: string, conversationId: string, text: string): Promise<boolean> {
  const body = text.trim();
  if (!body || sending) return false;
  sending = true;
  const key = threadKey(accountId, conversationId);
  const pendingId = `pending-${Date.now()}`;
  const withoutPending = () => (modelStore.get().messages[key] ?? []).filter((message) => message.id !== pendingId);
  const pending: DiscordMessage = {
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
    await call<{ accepted: boolean }>('discord_personal_send', {
      slot: accountId,
      channelId: conversationId,
      text: body,
    });
    update({ messages: { ...modelStore.get().messages, [key]: withoutPending() } });
    sending = false;
    void loadMessages(accountId, conversationId, true);
    return true;
  } catch (failure) {
    failed(errorText(failure));
    update({ messages: { ...modelStore.get().messages, [key]: withoutPending() } });
    return false;
  } finally {
    sending = false;
  }
}

// Polling runs only while at least one controller consumer is mounted (reference counted). Overlap is prevented by the busy sets.
/** Returns the release function. */
export const acquireDiscordPolling = createChannelPolling({
  ...appConfig.inbox.polling.discord,
  refreshList: refreshAllDiscord,
  refreshOpen: function refreshOpenMessages() {
    const open = modelStore.get().open;
    if (open) void loadMessages(open.accountId, open.conversationId, true);
  },
});
