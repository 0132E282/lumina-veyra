import { useEffect, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { messageKey, type ChannelMessage, type ChannelThread } from '@/features/inbox/channel';
import type { MailServers } from '@/features/mail/mailProviders';
import { withSignature } from '@/features/mail/mail-signature';

// Module-level store: survives component remounts. The password only travels to the native side once (connect);
// it is never kept here and never returned.
type Settings = MailServers & { email: string; name?: string; picture?: string; provider?: string };
type MessageRef = { uid: number; messageId: string | null; fromName: string; fromAddress: string; replyTo: string; timestamp: number; self: boolean };
type RawThread = { id: string; subject: string; name: string; snippet: string; timestamp: number; unread: boolean; messages: MessageRef[] };
type Attachment = { name: string; size: number };
type Fetched = { uid: number; messageId: string | null; fromName: string; fromAddress: string; to: string; subject: string; timestamp: number; text: string; html: string | null; attachments: Attachment[]; self: boolean };
type ThreadMeta = { subject: string; snippet: string; messages: MessageRef[] };

export type MailFolder = 'inbox' | 'drafts' | 'sent' | 'spam' | 'trash';

export type MailState = {
  folder: MailFolder;
  loaded: boolean; busy: boolean; error: string | null;
  accounts: Settings[]; threads: ChannelThread[]; messages: Record<string, ChannelMessage[]>; loadingThread: string | null;
};

const LIST_LIMIT = 50;
const THREAD_MESSAGES = 10;
const POLL_MS = 60_000;
const initial: MailState = { folder: 'inbox', loaded: false, busy: false, error: null, accounts: [], threads: [], messages: {}, loadingThread: null };

let state = initial;
const listeners = new Set<() => void>();
const meta = new Map<string, ThreadMeta>();
const bodies = new Map<string, Fetched>();
let started = false;
let refreshing: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let active = false;

function set(patch: Partial<MailState>) { state = { ...state, ...patch }; listeners.forEach((l) => l()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useMail(): MailState {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => { if (!started) void start(); }, []);
  return snapshot;
}

function message(e: unknown, fallback: string): string {
  if (typeof e === 'string' && e) return e;
  return e instanceof Error && e.message ? e.message : fallback;
}
const call = <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

async function start() {
  started = true;
  if (!isTauri()) { set({ loaded: true }); return; }
  try {
    const accounts = await call<Settings[]>('mail_accounts');
    set({ accounts, loaded: true });
    if (accounts.length) await refresh();
  } catch (e) { set({ loaded: true, error: message(e, 'Không đọc được danh sách tài khoản mail.') }); }
}

const avatarOf = new Map<string, string | null>(); // address -> data URL, null = none found
function addressOf(accountId: string, threadId: string): string | undefined {
  const refs = meta.get(messageKey(accountId, threadId))?.messages ?? [];
  for (let i = refs.length - 1; i >= 0; i--) {
    const message = refs[i]!;
    if (!message.self) return message.fromAddress.trim().toLowerCase();
  }
  return refs[refs.length - 1]?.fromAddress.trim().toLowerCase();
}
function profilePhotos() {
  return new Map(state.accounts.map(a => [a.email.toLowerCase(), a.picture]));
}

function applyAvatars() {
  const profiles = profilePhotos();
  set({ threads: state.threads.map(t => {
    const address = addressOf(t.accountId, t.id);
    const avatar = address && (profiles.get(address) || avatarOf.get(address));
    if ((avatar || undefined) === t.avatar) return t;
    return { ...t, avatar: avatar || undefined };
  }) });
}

let filling = false;
let refillRequested = false;
async function fillAvatars() {
  if (!isTauri()) return;
  if (filling) { refillRequested = true; return; }
  filling = true;
  try {
    const profiles = profilePhotos();
    const pending = new Set<string>();
    for (const thread of state.threads) {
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
        } catch { /* Retry failed requests on the next refresh. */ }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (updated) applyAvatars();
  } finally {
    filling = false;
    if (refillRequested) { refillRequested = false; void fillAvatars(); }
  }
}

function toThread(accountId: string, t: RawThread): ChannelThread {
  const preview = [t.subject, t.snippet].filter(Boolean).join(' - ');
  const senders = [...new Set(t.messages.filter(m => !m.self && m.fromAddress)
    .map(m => m.fromAddress.trim().toLowerCase()))];
  return { id: t.id, accountId, mail: { subject: t.subject, senders }, name: t.name, preview, timestamp: t.timestamp, unread: t.unread };
}

export function refresh(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const accounts = state.accounts;
    const folder = state.folder;
    if (!accounts.length || !isTauri()) return;
    set({ busy: true });
    const threads: ChannelThread[] = [];
    const errors: string[] = [];
    await Promise.all(accounts.map(async (account) => {
      try {
        const raw = await call<RawThread[]>('mail_list', { account: account.email, limit: LIST_LIMIT, folder });
        for (const t of raw) { meta.set(messageKey(account.email, t.id), { subject: t.subject, snippet: t.snippet, messages: t.messages }); threads.push(toThread(account.email, t)); }
      } catch (e) { errors.push(message(e, 'Không tải được hộp thư.')); }
    }));
    // Keep the previous list of an account whose refresh failed instead of blanking it.
    const failed = errors.length > 0;
    const kept = failed ? state.threads.filter((t) => !threads.some((n) => n.accountId === t.accountId)) : [];
    if (!state.accounts.length) { set({ busy: false }); return; } // removed meanwhile
    if (state.folder !== folder) { set({ busy: false }); return; } // another folder was chosen meanwhile
    set({ busy: false, threads: [...threads, ...kept], error: errors[0] ?? null });
    applyAvatars();
    void fillAvatars();
    await Promise.all(Object.keys(state.messages).map((key) => loadThread(key, true)));
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function loadThread(key: string, silent: boolean) {
  const info = meta.get(key);
  if (!info) return;
  const accountId = key.slice(0, key.indexOf(':'));
  const refs = info.messages.slice(-THREAD_MESSAGES);
  if (!silent) {
    // Show what the list already knows (sender, subject, snippet) while the full message downloads, instead of a blank pane.
    const last = refs[refs.length - 1];
    const known = state.messages[key];
    if (last && (!known || known.length === 0) && !refs.some((ref) => bodies.has(`${accountId}:${state.folder}:${ref.uid}`))) {
      const text = [info.subject, info.snippet].filter(Boolean).join('\n\n');
      set({ messages: { ...state.messages, [key]: [{ id: `preview-${last.uid}`, sender: last.self ? 'Bạn' : last.fromName || last.fromAddress || 'Không rõ', text, timestamp: String(last.timestamp), self: last.self }] } });
    }
    set({ loadingThread: key });
  }
  try {
    // One connection for every message that is not cached yet (a connection per message made long threads very slow).
    const folder = state.folder;
    const wanted = refs.filter((ref) => !bodies.has(`${accountId}:${folder}:${ref.uid}`));
    if (wanted.length) {
      const fetched = await call<Fetched[]>('mail_fetch_many', { account: accountId, uids: wanted.map((ref) => ref.uid), folder });
      for (const mail of fetched) bodies.set(`${accountId}:${folder}:${mail.uid}`, mail);
      // Too large to download: a placeholder, so it is not asked for again and again.
      for (const ref of wanted) if (!bodies.has(`${accountId}:${folder}:${ref.uid}`)) bodies.set(`${accountId}:${folder}:${ref.uid}`, { uid: ref.uid, messageId: ref.messageId, fromName: ref.fromName, fromAddress: ref.fromAddress, to: '', subject: info.subject, timestamp: ref.timestamp, text: '[Thư quá lớn (trên 5 MB), không tải được nội dung.]', html: null, attachments: [], self: ref.self });
    }
    const list: ChannelMessage[] = refs.flatMap((ref) => {
      const m = bodies.get(`${accountId}:${state.folder}:${ref.uid}`);
      if (!m) return [];
      return [{ id: String(m.uid), sender: m.self ? 'Bạn' : m.fromName || m.fromAddress || 'Không rõ', text: m.text || (m.attachments.length ? `[Đính kèm: ${m.attachments.map((a) => a.name).join(', ')}]` : ''), timestamp: String(m.timestamp || ref.timestamp), self: m.self, mailInfo: { from: m.fromAddress, to: m.to, attachments: m.attachments }, ...(m.html ? { html: m.html } : {}) }];
    });
    const sent = (state.messages[key] ?? []).filter((x) => x.id.startsWith('local-') && !list.some((l) => l.self && l.text === x.text));
    set({ messages: { ...state.messages, [key]: [...list, ...sent] }, error: silent ? state.error : null });
    if (state.threads.some((t) => messageKey(t.accountId, t.id) === key && t.unread)) set({ threads: state.threads.map((t) => messageKey(t.accountId, t.id) === key ? { ...t, unread: false } : t) });
  } catch (e) {
    if (!silent) set({ error: message(e, 'Không tải được thư.') });
  } finally {
    if (!silent && state.loadingThread === key) set({ loadingThread: null });
  }
}

export function openThread(accountId: string, threadId: string): Promise<void> {
  const key = messageKey(accountId, threadId);
  // Register the key first so later refreshes keep this thread up to date.
  if (!state.messages[key]) set({ messages: { ...state.messages, [key]: [] } });
  return loadThread(key, false);
}

export async function sendReply(accountId: string, threadId: string, text: string, html?: string): Promise<boolean> {
  const key = messageKey(accountId, threadId);
  const info = meta.get(key);
  if (!info || !info.messages.length) { set({ error: 'Không tìm thấy hội thoại để trả lời.' }); return false; }
  const last = info.messages[info.messages.length - 1]!;
  const other = [...info.messages].reverse().find((m) => !m.self);
  // Reply to the last sender; when every message is ours, reuse the recipient of the last sent mail.
  const to = other?.replyTo || other?.fromAddress || bodies.get(`${accountId}:${state.folder}:${last.uid}`)?.to || '';
  if (!to) { set({ error: 'Không xác định được người nhận để trả lời.' }); return false; }
  try {
    const signed = withSignature(accountId, 'replies', text, html);
    await call('mail_send', { account: accountId, to, subject: info.subject, text: signed.text, html: signed.html ?? null, inReplyTo: last.messageId });
  } catch (e) { set({ error: message(e, 'Không gửi được thư.') }); return false; }
  const now = Date.now();
  const sent: ChannelMessage = { id: `local-${now}`, sender: 'Bạn', text, timestamp: String(now), self: true, ...(html ? { html } : {}) };
  set({ error: null, messages: { ...state.messages, [key]: [...(state.messages[key] ?? []), sent] }, threads: state.threads.map((t) => messageKey(t.accountId, t.id) === key ? { ...t, preview: `${info.subject} - ${text}`.slice(0, 200), timestamp: now } : t) });
  return true;
}

export type MailAttachment = { name: string; mime: string; data: string /* base64 */ };

export async function composeMail(args: { signatureId?: string; account: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; html: string; attachments?: MailAttachment[] }): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  const signed = withSignature(args.account, 'newMail', args.text, args.html || undefined, args.signatureId);
  await call('mail_compose', { account: args.account, to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, text: signed.text, html: signed.html ?? null, ...(args.attachments?.length ? { attachments: args.attachments } : {}) });
  void refresh();
}

export async function connectMail(args: { email: string; password: string } & MailServers): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  await call('mail_connect', { email: args.email, password: args.password, imapHost: args.imapHost, imapPort: args.imapPort, smtpHost: args.smtpHost, smtpPort: args.smtpPort });
  const accounts = await call<Settings[]>('mail_accounts');
  set({ accounts, error: null });
  void refresh();
}

export async function connectGoogleMail(clientId: string, clientSecret: string): Promise<void> {
  if (!isTauri()) throw new Error('Mail chỉ khả dụng trong ứng dụng desktop.');
  await call('mail_connect_google', { clientId, clientSecret });
  const accounts = await call<Settings[]>('mail_accounts');
  set({ accounts, error: null });
  void refresh();
}

/** Switches the list to another folder (inbox, drafts, sent, spam, trash) and loads it. */
export async function setMailFolder(next: MailFolder): Promise<void> {
  if (state.folder === next) return;
  meta.clear();
  set({ folder: next, threads: [], messages: {}, loadingThread: null, error: null });
  if (refreshing) await refreshing.catch(() => undefined);
  await refresh();
}

export async function removeMailAccount(accountId: string): Promise<void> {
  try { await call('mail_remove', { account: accountId }); } catch (e) { set({ error: message(e, 'Không xóa được tài khoản mail.') }); return; }
  for (const key of [...meta.keys()]) if (key.startsWith(`${accountId}:`)) meta.delete(key);
  for (const key of [...bodies.keys()]) if (key.startsWith(`${accountId}:`)) bodies.delete(key);
  const messages = Object.fromEntries(Object.entries(state.messages).filter(([key]) => !key.startsWith(`${accountId}:`)));
  set({ accounts: state.accounts.filter((a) => a.email !== accountId), threads: state.threads.filter((t) => t.accountId !== accountId), messages, error: null });
}

// Polling runs only while the channel is on screen and the document is visible.
function syncTimer() {
  const run = active && document.visibilityState === 'visible';
  if (run && !timer) timer = setInterval(() => { void refresh(); }, POLL_MS);
  if (!run && timer) { clearInterval(timer); timer = null; }
}
function onVisibility() { syncTimer(); if (active && document.visibilityState === 'visible') void refresh(); }
export function setMailActive(next: boolean) {
  if (active === next) return;
  active = next;
  if (next) { document.addEventListener('visibilitychange', onVisibility); void refresh(); } else document.removeEventListener('visibilitychange', onVisibility);
  syncTimer();
}
