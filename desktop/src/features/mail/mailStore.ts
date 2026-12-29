import { messageKey, type ChannelMessage, type ChannelThread } from '@/features/inbox/channel';
import { withSignature } from '@/features/mail/mail-signature';
import type { MailServers } from '@/features/mail/mailProviders';
import type { JsonObject } from '@/shared/json';
import { runSaga, store } from '@/store';
import { createStore } from '@/store/createStore';
import { createAction } from '@reduxjs/toolkit';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { requestLuminaCli } from '@/shared/luminaCli';
import { subscribeLuminaEvents } from '@/shared/luminaEvents';
import { useEffect } from 'react';
import { eventChannel } from 'redux-saga';
import { delay, race, call as sagaCall, take, takeLatest } from 'redux-saga/effects';

// Module-level store: survives component remounts. The password only travels to the native side once (connect);
// it is never kept here and never returned.
type Settings = MailServers & { email: string; name?: string; picture?: string; provider?: string };
type MessageRef = {
  uid: number;
  messageId: string | null;
  fromName: string;
  fromAddress: string;
  replyTo: string;
  timestamp: number;
  self: boolean;
};
type RawThread = {
  id: string;
  subject: string;
  name: string;
  snippet: string;
  timestamp: number;
  unread: boolean;
  messages: MessageRef[];
};
type Attachment = { name: string; size: number };
type Fetched = {
  uid: number;
  messageId: string | null;
  fromName: string;
  fromAddress: string;
  to: string;
  subject: string;
  timestamp: number;
  text: string;
  html: string | null;
  attachments: Attachment[];
  self: boolean;
};
type ThreadMeta = { subject: string; snippet: string; messages: MessageRef[] };

export type MailFolder = 'inbox' | 'drafts' | 'sent' | 'spam' | 'trash';

export type MailState = {
  folder: MailFolder;
  loaded: boolean;
  busy: boolean;
  error: string | null;
  accounts: Settings[];
  threads: ChannelThread[];
  messages: Record<string, ChannelMessage[]>;
  loadingThread: string | null;
};

const LIST_LIMIT = 50;
const THREAD_MESSAGES = 10;
const POLL_MS = 60_000;
const meta = new Map<string, ThreadMeta>();

// The inbox list is kept on this device and shown at once on the next start, while the server is asked again in the background
// (stale-while-revalidate). Avatars are left out (large); they are filled in again after the refresh.
const CACHE_KEY = 'lumina-mail-cache-v1';
function loadCache(): ChannelThread[] {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as {
      threads?: ChannelThread[];
      meta?: [string, ThreadMeta][];
    } | null;
    if (!Array.isArray(cached?.threads)) return [];
    for (const [key, info] of cached.meta ?? []) meta.set(key, info);
    return cached.threads;
  } catch {
    return [];
  }
}
let savedThreads: ChannelThread[] | null = null;
// Runs in a saga after every change of the mail state; writes only when the inbox list itself changed.
function saveCache(value: MailState) {
  if (value.folder !== 'inbox' || value.threads === savedThreads) return;
  savedThreads = value.threads;
  const keys = new Set(value.threads.map((thread) => messageKey(thread.accountId, thread.id)));
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        threads: value.threads.map(({ avatar: _avatar, ...thread }) => thread),
        meta: [...meta].filter(([key]) => keys.has(key)),
      }),
    );
  } catch {
    /* the cache is optional */
  }
}

const initial: MailState = {
  folder: 'inbox',
  loaded: false,
  busy: false,
  error: null,
  accounts: [],
  threads: loadCache(),
  messages: {},
  loadingThread: null,
};
const mailState = createStore<MailState>('mail', initial, { persist: saveCache });
const current = () => mailState.get();
const bodies = new Map<string, Fetched>();
let started = false;
let refreshing: { folder: MailFolder; run: Promise<void> } | null = null;
let active = false;

function set(patch: Partial<MailState>) {
  mailState.patch(patch);
}
export function useMail(): MailState {
  const snapshot = mailState.use();
  useEffect(() => {
    if (!started) void start();
  }, []);
  return snapshot;
}

function message<Thrown>(failure: Thrown, fallback: string): string {
  if (typeof failure === 'string' && failure) return failure;
  return failure instanceof Error && failure.message ? failure.message : fallback;
}
// Mail servers can be slow (large attachments, many messages) and Google sign-in waits for the user: allow 10 minutes.
export const mailCall = <T>(command: string, args: JsonObject = {}) =>
  requestLuminaCli(command, args, 600_000) as Promise<T>;
const call = mailCall;

async function start() {
  started = true;
  if (!isTauri()) {
    set({ loaded: true });
    return;
  }
  try {
    const accounts = await call<Settings[]>('mail_accounts');
    const known = new Set(accounts.map((settings) => settings.email));
    set({ accounts, loaded: true, threads: current().threads.filter((thread) => known.has(thread.accountId)) });
    if (accounts.length) await refresh();
  } catch (error) {
    set({ loaded: true, error: message(error, 'Không đọc được danh sách tài khoản mail.') });
  }
}

const avatarOf = new Map<string, string | null>(); // address -> data URL, null = none found
function addressOf(accountId: string, threadId: string): string | null {
  const refs = meta.get(messageKey(accountId, threadId))?.messages ?? [];
  for (let index = refs.length - 1; index >= 0; index--) {
    const message = refs[index]!;
    if (!message.self) return message.fromAddress.trim().toLowerCase();
  }
  return refs.at(-1)?.fromAddress.trim().toLowerCase() ?? null;
}
function profilePhotos() {
  return new Map(current().accounts.map((settings) => [settings.email.toLowerCase(), settings.picture]));
}

function applyAvatars() {
  const profiles = profilePhotos();
  set({
    threads: current().threads.map((thread) => {
      const address = addressOf(thread.accountId, thread.id);
      const avatar = address && (profiles.get(address) || avatarOf.get(address));
      if ((avatar || null) === (thread.avatar ?? null)) return thread;
      const { avatar: _avatar, ...rest } = thread;
      return avatar ? { ...rest, avatar } : rest;
    }),
  });
}

let filling = false;
let refillRequested = false;
async function fillAvatars() {
  if (!isTauri()) return;
  if (filling) {
    refillRequested = true;
    return;
  }
  filling = true;
  try {
    const profiles = profilePhotos();
    const pending = new Set<string>();
    for (const thread of current().threads) {
      const address = addressOf(thread.accountId, thread.id);
      if (address && !profiles.get(address) && !avatarOf.has(address)) pending.add(address);
    }
    const queue = pending.values();
    let updated = 0;
    const worker = async () => {
      for (const address of queue) {
        try {
          const image = await call<string | null>('mail_sender_avatar', { address });
          avatarOf.set(address, image);
          if (image && ++updated % 5 === 1) applyAvatars();
        } catch {
          /* Retry failed requests on the next refresh. */
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (updated) applyAvatars();
  } finally {
    filling = false;
    if (refillRequested) {
      refillRequested = false;
      void fillAvatars();
    }
  }
}

function toThread(accountId: string, thread: RawThread): ChannelThread {
  const preview = [thread.subject, thread.snippet].filter(Boolean).join(' - ');
  const senders = [
    ...new Set(
      thread.messages
        .filter((messageRef) => !messageRef.self && messageRef.fromAddress)
        .map((messageRef) => messageRef.fromAddress.trim().toLowerCase()),
    ),
  ];
  return {
    id: thread.id,
    accountId,
    mail: { subject: thread.subject, senders },
    name: thread.name,
    preview,
    timestamp: thread.timestamp,
    unread: thread.unread,
  };
}

export function refresh(): Promise<void> {
  // One refresh per folder at a time; asking for another folder starts at once (the older answer is discarded below).
  if (refreshing && refreshing.folder === current().folder) return refreshing.run;
  const folder = current().folder;
  const run = (async () => {
    const accounts = current().accounts;
    if (!accounts.length || !isTauri()) return;
    set({ busy: true });
    const threads: ChannelThread[] = [];
    const errors: string[] = [];
    await Promise.all(
      accounts.map(async (account) => {
        try {
          const raw = await call<RawThread[]>('mail_list', { account: account.email, limit: LIST_LIMIT, folder });
          for (const thread of raw) {
            meta.set(messageKey(account.email, thread.id), {
              subject: thread.subject,
              snippet: thread.snippet,
              messages: thread.messages,
            });
            threads.push(toThread(account.email, thread));
          }
        } catch (error) {
          errors.push(message(error, 'Không tải được hộp thư.'));
        }
      }),
    );
    // Keep the previous list of an account whose refresh failed instead of blanking it.
    const failed = errors.length > 0;
    const kept = failed
      ? current().threads.filter((thread) => !threads.some((node) => node.accountId === thread.accountId))
      : [];
    if (!current().accounts.length) {
      set({ busy: false });
      return;
    } // removed meanwhile
    if (current().folder !== folder) {
      set({ busy: false });
      return;
    } // another folder was chosen meanwhile
    set({ busy: false, threads: [...threads, ...kept], error: errors[0] ?? null });
    applyAvatars();
    void fillAvatars();
    await Promise.all(Object.keys(current().messages).map((key) => loadThread(key, true)));
  })().finally(() => {
    if (refreshing?.run === run) refreshing = null;
  });
  refreshing = { folder, run };
  return run;
}

function showThreadPreview(key: string, accountId: string, info: ThreadMeta, refs: MessageRef[]) {
  // Show what the list already knows (sender, subject, snippet) while the full message downloads, instead of a blank pane.
  const last = refs[refs.length - 1];
  const known = current().messages[key];
  if (
    last &&
    (!known || known.length === 0) &&
    !refs.some((ref) => bodies.has(`${accountId}:${current().folder}:${ref.uid}`))
  ) {
    // A snippet saved earlier can still hold a mail's style rules as text; they are not readable content.
    const snippet = info.snippet
      .replace(/[#.\w:,>*\s-]+\{[^{}]*\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const text = [info.subject, snippet].filter(Boolean).join('\n\n');
    set({
      messages: {
        ...current().messages,
        [key]: [
          {
            id: `preview-${last.uid}`,
            sender: last.self ? 'Bạn' : last.fromName || last.fromAddress || 'Không rõ',
            text,
            timestamp: String(last.timestamp),
            self: last.self,
          },
        ],
      },
    });
  }
}

function cacheOversizedMail(accountId: string, folder: MailFolder, info: ThreadMeta, wanted: MessageRef[]) {
  // Too large to download: a placeholder, so it is not asked for again and again.
  for (const ref of wanted)
    if (!bodies.has(`${accountId}:${folder}:${ref.uid}`))
      bodies.set(`${accountId}:${folder}:${ref.uid}`, {
        uid: ref.uid,
        messageId: ref.messageId,
        fromName: ref.fromName,
        fromAddress: ref.fromAddress,
        to: '',
        subject: info.subject,
        timestamp: ref.timestamp,
        text: '[Thư quá lớn (trên 5 MB), không tải được nội dung.]',
        html: null,
        attachments: [],
        self: ref.self,
      });
}

async function fetchMissingMail(accountId: string, info: ThreadMeta, refs: MessageRef[]) {
  const folder = current().folder;
  const wanted = refs.filter((ref) => !bodies.has(`${accountId}:${folder}:${ref.uid}`));
  if (wanted.length) {
    const fetched = await call<Fetched[]>('mail_fetch_many', {
      account: accountId,
      uids: wanted.map((ref) => ref.uid),
      folder,
    });
    for (const mail of fetched) bodies.set(`${accountId}:${folder}:${mail.uid}`, mail);
    cacheOversizedMail(accountId, folder, info, wanted);
  }
}

function threadMessages(accountId: string, refs: MessageRef[]): ChannelMessage[] {
  return refs.flatMap((ref) => {
    const fetched = bodies.get(`${accountId}:${current().folder}:${ref.uid}`);
    if (!fetched) return [];
    return [
      {
        id: String(fetched.uid),
        sender: fetched.self ? 'Bạn' : fetched.fromName || fetched.fromAddress || 'Không rõ',
        text:
          fetched.text ||
          (fetched.attachments.length
            ? `[Đính kèm: ${fetched.attachments.map((attachment) => attachment.name).join(', ')}]`
            : ''),
        timestamp: String(fetched.timestamp || ref.timestamp),
        self: fetched.self,
        mailInfo: { from: fetched.fromAddress, to: fetched.to, attachments: fetched.attachments },
        ...(fetched.html ? { html: fetched.html } : {}),
      },
    ];
  });
}

function markThreadRead(key: string) {
  if (current().threads.some((thread) => messageKey(thread.accountId, thread.id) === key && thread.unread))
    set({
      threads: current().threads.map((thread) =>
        messageKey(thread.accountId, thread.id) === key ? { ...thread, unread: false } : thread,
      ),
    });
}

async function loadThread(key: string, silent: boolean) {
  const info = meta.get(key);
  if (!info) return;
  const accountId = key.slice(0, key.indexOf(':'));
  const refs = info.messages.slice(-THREAD_MESSAGES);
  if (!silent) {
    showThreadPreview(key, accountId, info, refs);
    set({ loadingThread: key });
  }
  try {
    // One connection for every message that is not cached yet (a connection per message made long threads very slow).
    await fetchMissingMail(accountId, info, refs);
    const list = threadMessages(accountId, refs);
    const sent = (current().messages[key] ?? []).filter(
      (message) => message.id.startsWith('local-') && !list.some((line) => line.self && line.text === message.text),
    );
    set({ messages: { ...current().messages, [key]: [...list, ...sent] }, error: silent ? current().error : null });
    markThreadRead(key);
  } catch (error) {
    if (!silent) set({ error: message(error, 'Không tải được thư.') });
  } finally {
    if (!silent && current().loadingThread === key) set({ loadingThread: null });
  }
}

export function openThread(accountId: string, threadId: string): Promise<void> {
  const key = messageKey(accountId, threadId);
  // Register the key first so later refreshes keep this thread up to date.
  if (!current().messages[key]) set({ messages: { ...current().messages, [key]: [] } });
  return loadThread(key, false);
}

export async function sendReply(accountId: string, threadId: string, text: string, html?: string): Promise<boolean> {
  const key = messageKey(accountId, threadId);
  const info = meta.get(key);
  if (!info || !info.messages.length) {
    set({ error: 'Không tìm thấy hội thoại để trả lời.' });
    return false;
  }
  const last = info.messages[info.messages.length - 1]!;
  const other = [...info.messages].reverse().find((messageRef) => !messageRef.self);
  // Reply to the last sender; when every message is ours, reuse the recipient of the last sent mail.
  const to =
    other?.replyTo || other?.fromAddress || bodies.get(`${accountId}:${current().folder}:${last.uid}`)?.to || '';
  if (!to) {
    set({ error: 'Không xác định được người nhận để trả lời.' });
    return false;
  }
  try {
    const signed = withSignature(accountId, 'replies', text, html);
    await call('mail_send', {
      account: accountId,
      to,
      subject: info.subject,
      text: signed.text,
      html: signed.html ?? null,
      inReplyTo: last.messageId,
    });
  } catch (error) {
    set({ error: message(error, 'Không gửi được thư.') });
    return false;
  }
  const now = Date.now();
  const sent: ChannelMessage = {
    id: `local-${now}`,
    sender: 'Bạn',
    text,
    timestamp: String(now),
    self: true,
    ...(html ? { html } : {}),
  };
  set({
    error: null,
    messages: { ...current().messages, [key]: [...(current().messages[key] ?? []), sent] },
    threads: current().threads.map((thread) =>
      messageKey(thread.accountId, thread.id) === key
        ? { ...thread, preview: `${info.subject} - ${text}`.slice(0, 200), timestamp: now }
        : thread,
    ),
  });
  return true;
}

export type MailAttachment = { name: string; mime: string; data: string /* base64 */ };

export async function composeMail(args: {
  signatureId?: string;
  account: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
}): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  const signed = withSignature(args.account, 'newMail', args.text, args.html || null, args.signatureId);
  await call('mail_compose', {
    account: args.account,
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
    subject: args.subject,
    text: signed.text,
    html: signed.html ?? null,
    ...(args.attachments?.length ? { attachments: args.attachments } : {}),
  });
  void refresh();
}

export async function connectMail(args: { email: string; password: string } & MailServers): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  await call('mail_connect', {
    email: args.email,
    password: args.password,
    imapHost: args.imapHost,
    imapPort: args.imapPort,
    smtpHost: args.smtpHost,
    smtpPort: args.smtpPort,
  });
  const accounts = await call<Settings[]>('mail_accounts');
  set({ accounts, error: null });
  void refresh();
}

export async function connectGoogleMail(clientId: string, clientSecret: string): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  // As soon as the browser hands back the code, bring the app to the front again.
  const unsubscribe = subscribeLuminaEvents('mail-google-redirect', () => {
    const view = getCurrentWindow();
    void view
      .unminimize()
      .then(() => view.show())
      .then(() => view.setFocus())
      .catch(() => {});
  });
  try {
    await call('mail_connect_google', { clientId, clientSecret });
  } finally {
    unsubscribe();
  }
  const accounts = await call<Settings[]>('mail_accounts');
  set({ accounts, error: null });
  void refresh();
}

/** Switches the list to another folder (inbox, drafts, sent, spam, trash) and loads it. */
export async function setMailFolder(next: MailFolder): Promise<void> {
  if (current().folder === next) return;
  meta.clear();
  set({ folder: next, threads: [], messages: {}, loadingThread: null, error: null });
  await refresh();
}

function clearAccountCache<Value>(cache: Map<string, Value>, accountId: string) {
  for (const key of cache.keys()) if (key.startsWith(accountId + ':')) cache.delete(key);
}

export async function removeMailAccount(accountId: string): Promise<void> {
  try {
    await call('mail_remove', { account: accountId });
  } catch (error) {
    set({ error: message(error, 'Không xóa được tài khoản mail.') });
    return;
  }
  clearAccountCache(meta, accountId);
  clearAccountCache(bodies, accountId);
  const messages = Object.fromEntries(
    Object.entries(current().messages).filter(([key]) => !key.startsWith(`${accountId}:`)),
  );
  set({
    accounts: current().accounts.filter((settings) => settings.email !== accountId),
    threads: current().threads.filter((thread) => thread.accountId !== accountId),
    messages,
    error: null,
  });
}

// Polling is a saga: it runs only while the channel is on screen, skips ticks while the window is hidden and refreshes
// at once when it becomes visible again. Turning it off (or on again) cancels the running loop.
const mailActive = createAction<boolean>('mail/active');
const visibility = () =>
  eventChannel<DocumentVisibilityState>((emit) => {
    const onChange = () => emit(document.visibilityState);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  });
function* pollMail({ payload: on }: ReturnType<typeof mailActive>) {
  if (!on) return;
  const changes: ReturnType<typeof visibility> = yield sagaCall(visibility);
  try {
    if (document.visibilityState === 'visible') yield sagaCall(refresh);
    while (true) {
      const { tick, change }: { tick?: true; change?: DocumentVisibilityState } = yield race({
        tick: delay(POLL_MS, true),
        change: take(changes),
      });
      if (change === 'visible' || (tick && document.visibilityState === 'visible')) yield sagaCall(refresh);
    }
  } finally {
    changes.close();
  }
}
runSaga(function* watchMail() {
  yield takeLatest(mailActive.type, pollMail);
});
let background = false;
let polling = false;
function syncMailPolling() {
  const on = active || background;
  if (polling === on) return;
  polling = on;
  store.dispatch(mailActive(on));
}
export function setMailActive(next: boolean) {
  active = next;
  syncMailPolling();
}
/** Keeps polling on while an account exists, even when the mail channel is not on screen (for notifications). */
export function setMailBackground(next: boolean) {
  background = next;
  syncMailPolling();
}
