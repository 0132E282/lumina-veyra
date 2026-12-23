import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { chatMuted } from '@/features/inbox/notification-settings';
import { receiveLocalMessage } from '@/features/inbox/thread-preferences';
import { toMs } from '@/features/inbox/chat-time';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { validChatFile } from '@/features/inbox/chat-file';
import { receiveReaction } from '@/features/inbox/reactions';
import { receiveDelivery } from '@/features/zalo/delivery-status.mjs';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ConversationZaloPersonalView } from '@/features/inbox/ConversationZaloPersonalView';
import { bubbleForIncoming } from '@/features/inbox/popup-chats';
import { createSessionQueue } from '@/features/zalo/session-queue.mjs';
import { formatCountdown, remainingSeconds } from '@/features/zalo/countdown.mjs';
import { mergeMessages } from '@/features/zalo/merge-messages.mjs';
import { mergeGroupSnapshot } from '@/features/zalo/merge-groups.mjs';
import { DESKTOP_REQUIRED } from '@/features/zalo/desktop-only.mjs';
import { hasNativeBridge, invoke, listenToZalo } from '@/features/zalo/transport';
import { acceptsAttempt, statusAfterStop } from '@/features/zalo/attempt.mjs';
import { forgetThenStop } from '@/features/zalo/disconnect.mjs';
import { loadPreviews, savePreview } from '@/features/zalo/preview-store';

type Message = { senderId?: string; threadId: string; group: boolean; id: string; sender: string; text: string; timestamp: string; self: boolean; unsupported?: boolean; quotable?: boolean; replyTo?: { sender: string; text: string } | null; kind?: 'file' | 'image' };
type Attachment = { kind: 'image' | 'file'; filename: string; size: number | null; available: boolean; preview?: string; previewStatus?: 'loading' | 'error' | 'ready' };
type ThreadProfile = { gender?: 'male' | 'female'; name?: string; image?: string };
type AccountInfo = { id: string; name: string | null; connected: boolean };
type CachedSnapshot = { accountId?: string; accountName: string | null; statusText?: string | null; groups: { id: string; name: string | null }[]; messages: Message[]; avatars?: Record<string, string> };
const savedProfiles = (saved: CachedSnapshot): Record<string, ThreadProfile> => Object.fromEntries(Object.entries(saved.avatars ?? {}).filter(([key, image]) => /^(user|group):\d{1,128}$/.test(key) && image.length <= 180000 && /^data:image\/(png|jpeg|webp);base64,/.test(image)).map(([key, image]) => [key, { image }]));
type ZaloEvent = { messageIds?: string[]; state?: string; gender?: string; actor?: string; emoji?: string; ids?: unknown; attemptId?: string; cache?: CachedSnapshot;  type: string; connected?: boolean; pendingSends?: boolean; kind?: string; image?: string; message?: Message | string; requestId?: string; messageId?: string | null; groups?: { id: string; name: string | null }[]; partial?: boolean; empty?: boolean; complete?: boolean; threadId?: string; group?: boolean; name?: string; filename?: string; size?: number | null; available?: boolean; messages?: Message[]; deadline?: number; code?: string; profile?: { name?: string | null; statusText?: string | null } | null };
type Model = { status: string; qr: string | null; messages: Message[]; error: string | null; sending: boolean; deadline: number | null; accountName: string | null; accountStatusText: string | null; accountAvatar: string | null; threadProfiles: Record<string, ThreadProfile>; attachments: Record<string, Attachment>; groups: { id: string; name: string | null }[]; groupSync: 'idle' | 'loading' | 'partial' | 'empty' | 'ready' | 'error'; groupSyncError: string | null; history: Record<string, 'loading' | 'partial' | 'error'>; directVerification: Record<string, string>; selectedThread: string; verifiedGroups: string[]; verifiedDirect: string[]; notice: string | null; sessionWarning: string | null; cleanupWarning: boolean; cacheStatus: 'loading' | 'ready' | 'none' | 'error'; accounts: AccountInfo[]; selectedAccount: string | null; friends: string[] | null; accountAvatars: Record<string, string>; otherAccounts: Record<string, { name: string | null; groups: { id: string; name: string | null }[]; messages: Message[] }> };
let model: Model = { status: 'Chưa kết nối', qr: null, messages: [], error: null, sending: false, deadline: null, accountName: null, accountStatusText: null, accountAvatar: null, threadProfiles: {}, attachments: {}, groups: [], groupSync: 'idle', groupSyncError: null, history: {}, directVerification: {}, selectedThread: '', verifiedGroups: [], verifiedDirect: [], notice: null, sessionWarning: null, cleanupWarning: false, cacheStatus: 'loading', accounts: [], selectedAccount: null, friends: null, accountAvatars: {}, otherAccounts: {} };
const subscribers = new Set<() => void>();
const pending = new Map<string, { message: Message; preview?: string; resolve: (sent: boolean) => void }>();
let initialized: Promise<void> | undefined;
let activeAttempt: string | null = null;
const connectionQueue = createSessionQueue();
let initialCache: Promise<void> | null = null;
let autoRestoreStarted = false;
function update(patch: Partial<Model>) { model = { ...model, ...patch }; subscribers.forEach((fn) => fn()); }
function mergeIncoming(incoming: Message[]) {
  const merged = mergeMessages(model.messages, incoming, model.selectedThread);
  const before = new Set(model.messages.filter((m) => m.group).map((m) => m.threadId));
  const after = new Set(merged.filter((m) => m.group).map((m) => m.threadId));
  const history = { ...model.history };
  for (const id of before) if (!after.has(id) && history[id] === 'partial') delete history[id];
  return { messages: merged, history };
}
function subscribe(fn: () => void) { subscribers.add(fn); return () => { subscribers.delete(fn); }; }
function useZalo() { return useSyncExternalStore(subscribe, () => model); }
function init() {
  initialized ??= listenToZalo<ZaloEvent>((e) => {
    if (e.type === 'reattach' && e.attemptId) {
      activeAttempt = e.attemptId;
      update({ status: e.connected ? 'Đã kết nối · thử nghiệm' : 'Đang tạo mã QR…', notice: e.pendingSends ? 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.' : null });
      return;
    }
    if (e.type === 'reattach_partial') { update({ sessionWarning: 'Một phần sự kiện trong phiên đã bị bỏ lỡ; danh sách và lịch sử có thể chưa đầy đủ.' }); return; }
    if (e.type === 'reattach_pending') { update({ notice: 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.' }); return; }
    if (e.type === 'transport_error') { update({ error: 'Mất kết nối hoặc bỏ lỡ sự kiện từ dịch vụ Zalo cục bộ. Hãy tải lại trang và kiểm tra trạng thái.' }); return; }
    if (!acceptsAttempt(activeAttempt, e.attemptId)) return;
    if (e.type === 'reaction' || e.type === 'reaction_error') {
      receiveReaction(model.selectedAccount ?? '', { ...e, messageId: e.messageId ?? undefined });
      return;
    }
    if (e.type === 'delivery') {
      if (model.selectedAccount && e.threadId) receiveDelivery(model.selectedAccount, { threadId: e.threadId, group: e.group, messageIds: e.messageIds, state: e.state });
      return;
    }
    if (e.type === 'login') {
      if ((e.kind === 'started' || e.kind === 'restoring') && typeof e.deadline === 'number') update({ deadline: e.deadline });
      else if (e.kind === 'qr' && e.image?.startsWith('data:image/png;base64,') && e.image.length < 2_000_000) update({ qr: e.image, status: 'Quét mã QR bằng Zalo', error: null, messages: [] });
      else if (e.kind === 'scanned') update({ status: 'Đã quét, chờ xác nhận', qr: null });
      else if (e.kind === 'expired' || e.kind === 'declined') update({ status: 'Mã QR hết hạn hoặc bị từ chối', qr: null });
    } else if (e.type === 'profile' && model.status === 'Đã kết nối · thử nghiệm') update({ accountName: typeof e.profile?.name === 'string' ? e.profile.name : model.accountName, accountStatusText: e.profile && 'statusText' in e.profile ? e.profile.statusText ?? '' : model.accountStatusText });
    else if (e.type === 'avatar' && model.status === 'Đã kết nối · thử nghiệm' && typeof e.image === 'string' && e.image.length <= 1_398_200 && /^data:image\/(png|jpeg|webp);base64,/.test(e.image)) { update({ accountAvatar: e.image, ...(model.selectedAccount ? { accountAvatars: { ...model.accountAvatars, [model.selectedAccount]: e.image } } : {}) }); if (model.selectedAccount) void savePreview(`avatar:${model.selectedAccount}`, e.image); }
    else if ((e.type === 'attachment' || e.type === 'attachment_preview' || e.type === 'attachment_preview_error') && model.status === 'Đã kết nối · thử nghiệm' && typeof e.threadId === 'string' && /^\d{1,128}$/.test(e.threadId) && typeof e.group === 'boolean' && typeof e.messageId === 'string' && /^\d{1,128}$/.test(e.messageId)) {
      const key = `${e.group ? 'group' : 'user'}:${e.threadId}:${e.messageId}`;
      const previous = model.attachments[key];
      if (e.type === 'attachment' && (e.kind === 'file' || e.kind === 'image') && typeof e.filename === 'string' && e.filename.length <= 360 && typeof e.available === 'boolean') {
        if (previous || Object.keys(model.attachments).length < 100) update({ attachments: { ...model.attachments, [key]: { kind: e.kind, filename: e.filename, size: typeof e.size === 'number' && Number.isSafeInteger(e.size) && e.size >= 0 ? e.size : null, available: e.available, preview: previous?.preview, previewStatus: e.kind === 'image' ? (previous?.preview ? 'ready' : previous?.previewStatus === 'error' ? 'error' : e.available ? 'loading' : 'error') : undefined } } });
      } else if (e.type === 'attachment_preview' && previous && typeof e.image === 'string' && e.image.length <= 1398200 &&
        (previous.kind === 'image' ? /^data:image\/(png|gif|jpeg|webp);base64,/.test(e.image) :
          previous.filename === 'voice.m4a' && e.image.startsWith('data:audio/mp4;base64,'))) { if (model.selectedAccount) void savePreview(model.selectedAccount + ":" + key, e.image); update({ attachments: { ...model.attachments, [key]: { ...previous, preview: e.image, previewStatus: 'ready' } } }); }
      else if (e.type === 'attachment_preview_error' && previous?.kind === 'image') update({ attachments: { ...model.attachments, [key]: { ...previous, previewStatus: 'error' } } });
    }
    else if ((e.type === 'thread_profile' || e.type === 'thread_avatar') && model.status === 'Đã kết nối · thử nghiệm' && typeof e.threadId === 'string' && /^\d{1,128}$/.test(e.threadId) && typeof e.group === 'boolean') {
      const key = `${e.group ? 'group' : 'user'}:${e.threadId}`;
      const verified = e.group ? model.verifiedGroups.includes(e.threadId) : model.verifiedDirect.includes(e.threadId);
      const groupMember = !e.group && model.messages.some(m => m.group && !m.self && m.senderId === e.threadId);
      if (verified || groupMember) {
        const prior = model.threadProfiles[key] ?? {};
        const name = e.type === 'thread_profile' && typeof e.name === 'string' && e.name.length <= 240 ? e.name : prior.name;
        const image = e.type === 'thread_avatar' && typeof e.image === 'string' && e.image.length <= 180000 && /^data:image\/(png|jpeg|webp);base64,/.test(e.image) ? e.image : prior.image;
        const gender = e.type === 'thread_avatar' ? prior.gender
          : !e.group && (e.gender === 'male' || e.gender === 'female') ? e.gender : undefined;
        update({ threadProfiles: { ...model.threadProfiles, [key]: { name, image, gender } } });
      }
    }
    else if (e.type === 'friends' && model.status === 'Đã kết nối · thử nghiệm' && Array.isArray(e.ids)) update({ friends: (e.ids as unknown[]).filter((id): id is string => typeof id === 'string' && /^\d{1,128}$/.test(id)).slice(0, 5000) });
    else if (e.type === 'connected' && model.status !== 'Đã kết nối · thử nghiệm') update({ status: 'Đã kết nối · thử nghiệm', qr: null, deadline: null, accountName: null, accountStatusText: null, accountAvatar: null, threadProfiles: {}, attachments: {}, groups: [], messages: [], history: {}, directVerification: {}, selectedThread: '', verifiedGroups: [], verifiedDirect: [], notice: null, friends: null }), void loadAccounts(), setTimeout(() => void loadAccounts(), 2500);
    else if (e.type === 'message' && model.status === 'Đã kết nối · thử nghiệm' && e.message && typeof e.message !== 'string') {
      const m = e.message;
      // Someone wrote in a conversation that is not on screen: a bubble appears at the corner (unless the Zalo inbox is open).
      if (!m.self && typeof m.threadId === 'string') {
        const key = `${m.group ? 'group' : 'user'}:${m.threadId}`;
        if (model.selectedAccount) receiveLocalMessage(model.selectedAccount + '|' + key, toMs(String(m.timestamp)));
        const name = m.group ? (model.groups.find((g) => g.id === m.threadId)?.name || `Nhóm ${m.threadId}`) : (m.sender || `Hội thoại ${m.threadId}`);
        if (!chatMuted('zalo:' + model.selectedAccount, key)) bubbleForIncoming('zalo', { key: `zalo:${key}`, channel: 'zalo', name, threadId: m.threadId, group: !!m.group, ...(model.threadProfiles[key]?.image ? { avatar: model.threadProfiles[key]!.image } : {}) });
      }
      update({ ...mergeIncoming([e.message]), ...(e.message.group ? { verifiedGroups: Array.from(new Set([...model.verifiedGroups, e.message.threadId])) } : { verifiedDirect: Array.from(new Set([...model.verifiedDirect, e.message.threadId])) }), notice: null });
    }
    else if (e.type === 'cache' && model.status === 'Đã kết nối · thử nghiệm' && e.cache) update({ accountName: model.accountName ?? e.cache.accountName, accountStatusText: model.accountStatusText ?? e.cache.statusText ?? null, groups: e.cache.groups, messages: mergeMessages(model.messages, e.cache.messages, model.selectedThread), cacheStatus: 'ready' }), void hydratePreviews(e.cache.messages);
    else if (e.type === 'cache_error') update({ cacheStatus: 'error' });
    else if (e.type === 'session_warning') update({ sessionWarning: 'Không lưu được phiên vào kho khóa. Lần sau cần quét mã QR.' });
    else if (e.type === 'session_cleanup_warning') update({ cleanupWarning: true });
    else if (e.type === 'session_cleanup_ok') update({ cleanupWarning: false });
    else if (e.type === 'groups_loading' && model.status === 'Đã kết nối · thử nghiệm') update({ groupSync: 'loading', groupSyncError: null });
    else if (e.type === 'groups' && model.status === 'Đã kết nối · thử nghiệm' && Array.isArray(e.groups)) { const merged = mergeGroupSnapshot(model.groups, model.verifiedGroups, e.groups); update({ ...merged, groupSync: e.complete === false ? 'loading' : e.empty ? 'empty' : 'partial' }); }
    else if (e.type === 'groups_error' && model.status === 'Đã kết nối · thử nghiệm') update({ groupSync: 'error', groupSyncError: e.code === 'group_timeout' ? 'Zalo phản hồi quá chậm (GROUPS_TIMEOUT). Hãy thử đồng bộ lại.' : e.code === 'group_response_invalid' ? 'Zalo trả dữ liệu nhóm không đúng định dạng (GROUPS_FORMAT); danh sách cũ được giữ lại.' : 'Không tải được nhóm từ Zalo (GROUPS_REQUEST). Kiểm tra kết nối và thử lại.' });
    else if (e.type === 'direct_verified' && model.status === 'Đã kết nối · thử nghiệm' && e.threadId && /^\d{1,128}$/.test(e.threadId)) { const directVerification = { ...model.directVerification }; delete directVerification[e.threadId]; update({ verifiedDirect: Array.from(new Set([...model.verifiedDirect, e.threadId])), directVerification }); }
    else if (e.type === 'direct_verify_error' && model.status === 'Đã kết nối · thử nghiệm' && e.threadId && !model.verifiedDirect.includes(e.threadId)) update({ directVerification: { ...model.directVerification, [e.threadId]: e.code || 'DIRECT_REQUEST' } });
    else if (e.type === 'group_history' && model.status === 'Đã kết nối · thử nghiệm' && e.threadId && Array.isArray(e.messages)) { const merged = mergeIncoming(e.messages); const retained = merged.messages.some((m) => m.group && m.threadId === e.threadId); update({ ...merged, history: { ...merged.history, [e.threadId]: e.messages.length && !retained ? 'error' : 'partial' } }); }
    else if (e.type === 'group_history_error' && model.status === 'Đã kết nối · thử nghiệm' && e.threadId) update({ history: { ...model.history, [e.threadId]: 'error' } });
    else if (e.type === 'sent' && e.requestId) { const m = pending.get(e.requestId); pending.delete(e.requestId); if (m) {
      if (m.preview) {
        const key = `${m.message.group ? 'group' : 'user'}:${m.message.threadId}:${e.messageId || m.message.id}`;
        if (model.selectedAccount) void savePreview(model.selectedAccount + ":" + key, m.preview);
        update({ attachments: { ...model.attachments, [key]: { kind: m.preview.startsWith('data:audio/') ? 'file' : 'image', filename: m.message.text, available: false, size: null, preview: m.preview, previewStatus: 'ready' } } });
      }
      m.resolve(true); const canPlace = !!e.messageId || !!m.message.kind; update({ ...(canPlace ? mergeIncoming([{ ...m.message, id: e.messageId || m.message.id }]) : {}), notice: canPlace ? null : 'Đã gửi; tin nhắn có thể xuất hiện khi đồng bộ.', error: null, sending: false }); } }
    else if (e.type === 'send_error') { if (e.requestId) { pending.get(e.requestId)?.resolve(false); pending.delete(e.requestId); } update({ error: 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.', sending: false }); }
    else if (e.type === 'error') update({ status: 'Kết nối thất bại', qr: null, accountName: model.cacheStatus === 'ready' ? model.accountName : null, accountStatusText: model.cacheStatus === 'ready' ? model.accountStatusText : null, accountAvatar: null, threadProfiles: {}, attachments: {}, deadline: e.code === 'timeout' ? model.deadline : null, error: typeof e.message === 'string' ? e.message : 'Lỗi kết nối' });
    else if (e.type === 'disconnected' || e.type === 'stopped') {
      const unknown = pending.size > 0;
      const result = statusAfterStop(model.status, model.error, unknown);
      pending.forEach((item) => item.resolve(false)); pending.clear();
      update({ ...result, qr: null, sending: false, verifiedGroups: [], verifiedDirect: [], directVerification: {}, accountName: model.cacheStatus === 'ready' ? model.accountName : null, accountStatusText: model.cacheStatus === 'ready' ? model.accountStatusText : null, accountAvatar: null, threadProfiles: {}, attachments: {} });
    }
  }).then(() => {
    initialCache = invoke<CachedSnapshot | null>('zalo_cached_load').then((saved) => {
      if (model.status === 'Chưa kết nối') update(saved ? { accountName: saved.accountName, accountStatusText: saved.statusText ?? null, groups: saved.groups, messages: mergeMessages([], saved.messages), threadProfiles: savedProfiles(saved), cacheStatus: 'ready' } : { cacheStatus: 'none' });
      else if (model.status === 'Đã kết nối · thử nghiệm' && saved) update({ threadProfiles: { ...savedProfiles(saved), ...model.threadProfiles }, accountName: model.accountName ?? saved.accountName, accountStatusText: model.accountStatusText ?? saved.statusText ?? null, groups: mergeGroupSnapshot(saved.groups, model.verifiedGroups, model.groups).groups, messages: mergeMessages(model.messages, saved.messages, model.selectedThread), cacheStatus: 'ready' });
      if (saved) void hydratePreviews(saved.messages);
      if (saved?.accountId && !model.selectedAccount) update({ selectedAccount: saved.accountId });
      void loadAccounts();
    }).catch(() => { if (model.status === 'Chưa kết nối') update({ cacheStatus: 'error' }); });
  }).catch((error: unknown) => { initialized = undefined; throw error; });
  return initialized;
}
const errorText = (e: unknown) => !hasNativeBridge() ? DESKTOP_REQUIRED : typeof e === 'string' ? e : e instanceof Error ? e.message : 'Không thể sử dụng Zalo trong môi trường này.';
export async function loadAccounts() {
  try {
    const accounts = await invoke<AccountInfo[]>('zalo_accounts');
    if (!Array.isArray(accounts)) return;
    const clean = accounts.filter((a) => typeof a?.id === 'string' && /^\d{1,128}$/.test(a.id)).slice(0, 100).map((a) => ({ id: a.id, name: typeof a.name === 'string' ? a.name : null, connected: a.connected === true }));
    const connected = clean.find((a) => a.connected);
    const saved = await loadPreviews(clean.map((a) => `avatar:${a.id}`));
    const avatars = { ...model.accountAvatars };
    for (const a of clean) { const image = saved[`avatar:${a.id}`]; if (image) avatars[a.id] = image; }
    if (connected && model.accountAvatar) { avatars[connected.id] = model.accountAvatar; void savePreview(`avatar:${connected.id}`, model.accountAvatar); }
    update({ accounts: clean, accountAvatars: avatars, ...(connected ? { selectedAccount: connected.id } : {}) });
  } catch { /* The list is a convenience; keep the previous one. */ }
}
// Cached snapshots of the other accounts, for the read-only "all accounts" view.
let loadingOthers = false;
function loadOtherAccounts() {
  if (!hasNativeBridge() || loadingOthers) return;
  const ids = model.accounts.map((a) => a.id).filter((id) => id !== model.selectedAccount).slice(0, 10);
  if (!ids.length) return;
  loadingOthers = true;
  void (async () => {
    const found: Model['otherAccounts'] = {};
    for (const id of ids) {
      try {
        const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
        if (saved && Array.isArray(saved.messages)) found[id] = { name: saved.accountName, groups: saved.groups ?? [], messages: mergeMessages([], saved.messages) };
      } catch { /* Skip an unreadable account. */ }
    }
    loadingOthers = false;
    update({ otherAccounts: found });
  })();
}
// Switching signs the worker out of the current account and restores the saved session of another one.
export function switchAccount(id: string) {
  if (!hasNativeBridge() || !/^\d{1,128}$/.test(id) || (id === model.selectedAccount && model.status !== 'Chưa kết nối' && model.status !== 'Kết nối thất bại' && model.status !== 'Đã ngắt kết nối')) return;
  const current = connectionQueue.next();
  const attemptId = crypto.randomUUID();
  activeAttempt = attemptId;
  autoRestoreStarted = true;
  pending.forEach((item) => item.resolve(false)); pending.clear();
  update({ status: 'Đang khôi phục kết nối…', qr: null, error: null, deadline: null, selectedAccount: id, friends: null, messages: [], attachments: {}, groups: [], groupSync: 'idle', history: {}, directVerification: {}, selectedThread: '', verifiedGroups: [], verifiedDirect: [], threadProfiles: {}, accountName: null, accountStatusText: null, accountAvatar: null, notice: null, sessionWarning: null, sending: false, cacheStatus: 'loading' });
  void connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      await invoke('zalo_stop');
      const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
      if (!connectionQueue.current(current)) return;
      update(saved ? { accountName: saved.accountName, accountStatusText: saved.statusText ?? null, groups: saved.groups, messages: mergeMessages([], saved.messages), threadProfiles: savedProfiles(saved), cacheStatus: 'ready' } : { cacheStatus: 'none' });
      if (saved) void hydratePreviews(saved.messages);
      const started = await invoke<boolean>('zalo_restore', { attemptId, account: id });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', error: 'Phiên của tài khoản này đã hết hạn. Hãy thêm lại tài khoản bằng mã QR.' });
      }
    } catch (e) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) { activeAttempt = null; update({ status: 'Chưa kết nối', error: errorText(e) }); }
    }
  });
}
// Re-attach previews saved from earlier sessions to cached image messages (they carry no remote URL).
async function hydratePreviews(messages: Message[]) {
  const keyFor = (m: Message) => `${m.group ? 'group' : 'user'}:${m.threadId}:${m.id}`;
  const images = messages.filter((m) => (m.kind === 'image' || m.text === 'voice.m4a') && !model.attachments[keyFor(m)]).slice(-100);
  const account = model.selectedAccount;
  const found = await loadPreviews(images.flatMap(m => [account + ':' + keyFor(m), keyFor(m)]));
  if (account !== model.selectedAccount) return;
  const added: Record<string, Attachment> = {};
  for (const m of images) {
    const preview = found[account + ':' + keyFor(m)] ?? found[keyFor(m)];
    if (preview && !model.attachments[keyFor(m)]) added[keyFor(m)] = { kind: preview.startsWith('data:audio/') ? 'file' : 'image', filename: m.text || 'Ảnh Zalo', size: null, available: false, preview, previewStatus: 'ready' };
  }
  if (Object.keys(added).length) update({ attachments: { ...added, ...model.attachments } });
}
async function autoRestore() {
  if (!hasNativeBridge()) return;
  await init();
  if (initialCache) await initialCache;
  if (autoRestoreStarted || !['Chưa kết nối', 'Kết nối thất bại', 'Đã ngắt kết nối'].includes(model.status)) return;
  autoRestoreStarted = true;
  const current = connectionQueue.next();
  const attemptId = crypto.randomUUID();
  activeAttempt = attemptId;
  update({ status: 'Đang khôi phục kết nối…', error: null });
  await connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      // A reload can lose React state while the native worker remains alive.
      await invoke('zalo_stop');
      if (!connectionQueue.current(current)) return;
      const started = await invoke<boolean>('zalo_restore', { attemptId });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối' });
      }
    } catch (e) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', error: errorText(e) });
      }
    }
  });
}
/** `startOpen` shows only the QR dialog and starts the login at once (used from the inbox); `onClosed` fires when that dialog is gone. */
export function ZaloConnect({ startOpen = false, onClosed }: { startOpen?: boolean; onClosed?: () => void } = {}) {
  const s = useZalo();
  const [open, setOpen] = useState(startOpen);
  const [signedOut, setSignedOut] = useState(new Set<string>());
  const [now, setNow] = useState(() => Date.now());
  const dialog = useRef<HTMLDialogElement>(null);
  const queue = useRef(connectionQueue);
  const desktop = hasNativeBridge();
  const active = s.status === 'Đã kết nối · thử nghiệm';
  const loading = s.status === 'Đang tạo mã QR…' || s.status === 'Đã quét, chờ xác nhận' || s.status === 'Đang khôi phục kết nối…';
  useEffect(() => { if (!startOpen && hasNativeBridge() && !loading) void loadAccounts(); }, [startOpen, loading, s.status]);
  useEffect(() => { if (open && !active && !dialog.current?.open) dialog.current?.showModal(); }, [open, active]);
  useEffect(() => {
    if (active && open) {
      dialog.current?.close();
      setOpen(false);
    }
  }, [active, open]);
  useEffect(() => {
    if (!open || s.deadline === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [open, s.deadline]);
  const seconds = remainingSeconds(s.deadline, now);
  const countdown = formatCountdown(seconds);
  function enqueue(action: () => Promise<void>) {
    void queue.current.enqueue(action);
  }
  function connect() {
    if (!desktop) return;
    const current = queue.current.next();
    const attemptId = crypto.randomUUID();
    activeAttempt = attemptId;
    update({ status: 'Đang tạo mã QR…', qr: null, error: null, deadline: null, accountName: null, accountStatusText: null, accountAvatar: null, threadProfiles: {}, attachments: {}, messages: [], groups: [], groupSync: 'idle', history: {}, directVerification: {}, selectedThread: '', verifiedGroups: [], verifiedDirect: [], notice: null, sessionWarning: null, cacheStatus: 'loading' });
    enqueue(async () => {
      try {
        await init();
        // A reload can lose React state while the native worker remains alive.
        await invoke('zalo_stop');
        if (!queue.current.current(current)) return;
        await invoke('zalo_start', { attemptId });
      } catch (e) {
        if (queue.current.current(current)) update({ status: 'Kết nối thất bại', error: errorText(e) });
      }
    });
  }
  function openDialog() { if (!desktop) return; setOpen(true); connect(); }
  useEffect(() => { if (startOpen) { if (desktop) connect(); else setOpen(false); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (startOpen && !open) onClosed?.(); }, [startOpen, open]); // eslint-disable-line react-hooks/exhaustive-deps
  function closeDialog() {
    setOpen(false);
    dialog.current?.close();
    if (model.status !== 'Đã kết nối · thử nghiệm') {
      activeAttempt = null;
      const current = queue.current.next();
      enqueue(async () => {
        try { await invoke('zalo_stop'); if (queue.current.current(current)) update({ status: 'Đã ngắt kết nối', qr: null, deadline: null, accountName: null, accountStatusText: null, accountAvatar: null }); }
        catch (e) { if (queue.current.current(current)) update({ error: errorText(e) }); }
      });
    }
  }
  function disconnect(account?: string) {
    const current = queue.current.next();
    return queue.current.enqueue(async () => {
      let running = active && (!account || account === s.selectedAccount);
      const result = await forgetThenStop(async () => {
        running = await invoke<boolean>('zalo_forget_session', { account });
        if (account) setSignedOut(prev => new Set(prev).add(account));
      }, async () => { if (running) await invoke('zalo_stop'); });
      if (!running) {
        if (result.vaultError) throw result.vaultError;
        return;
      }
      const vaultError = result.vaultError ? errorText(result.vaultError) : null;
      const stopError = result.stopError ? errorText(result.stopError) : null;
      if (!queue.current.current(current)) return;
      activeAttempt = null;
      const unknown = pending.size > 0;
      pending.forEach((item) => item.resolve(false));
      pending.clear();
      update({ status: stopError ? 'Không xác định trạng thái kết nối' : 'Đã ngắt kết nối', qr: null, messages: [], groups: [], history: {}, groupSync: 'idle', directVerification: {}, selectedThread: '', verifiedGroups: [], verifiedDirect: [], notice: null, sessionWarning: null, cleanupWarning: vaultError ? model.cleanupWarning : false, cacheStatus: vaultError || stopError ? 'ready' : 'none', sending: false, accountName: vaultError || stopError ? model.accountName : null, accountStatusText: vaultError || stopError ? model.accountStatusText : null, accountAvatar: null, threadProfiles: {}, attachments: {}, error: [vaultError && `Chưa xóa được phiên đã lưu: ${vaultError}`, stopError && `Chưa xác nhận dừng kết nối: ${stopError}`, unknown && 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.'].filter(Boolean).join(' ') || null });
    });
  }
  async function cleanupSessions() {
    try { await invoke('zalo_cleanup_sessions'); update({ cleanupWarning: false }); }
    catch (e) { update({ error: errorText(e) }); }
  }
  return <div>
    {!startOpen && <><div className="zalo-connection-toolbar"><strong>Tài khoản Zalo</strong><button type="button" className="button button-primary" onClick={openDialog} disabled={!desktop} aria-describedby={!desktop ? "zalo-desktop-required" : undefined}>Thêm tài khoản</button></div>
    {s.accounts.map(account => {
      const current = account.id === s.selectedAccount;
      const image = s.accountAvatars[account.id] || (current && active ? s.accountAvatar : undefined);
      const name = account.name || (current && s.accountName) || 'Zalo …' + account.id.slice(-4);
      return <article key={account.id} className="zalo-settings-account">
        <span className="zalo-settings-avatar">{image ? <img src={image} alt="" /> : name.slice(0, 1)}</span>
        <div className="zalo-settings-account-info"><strong>{name}</strong>
          <span><i className={current && active ? 'connected' : ''} />{current && active ? 'Đã kết nối' : current && loading ? s.status : signedOut.has(account.id) ? 'Đã đăng xuất' : 'Đã lưu trên máy'}</span>
        </div>
        <div className="account-actions">
          <AccountChatSettings account={'zalo:' + account.id} name={name} />
          {!(current && active) && <button type="button" className="chat-secondary-button" disabled={loading || !desktop}
            onClick={() => signedOut.has(account.id) ? openDialog() : switchAccount(account.id)}>{signedOut.has(account.id) ? 'Đăng nhập' : 'Kết nối'}</button>}
          {(current && active || !signedOut.has(account.id)) && <LogoutButton disabled={loading || !desktop} logout={() => disconnect(account.id)} />}
        </div>
      </article>;
    })}
    {!s.accounts.length && <div className="zalo-connection-empty"><h2>{s.accountName || 'Zalo cá nhân'}</h2><p>{s.status}</p>
      {!desktop && <p id="zalo-desktop-required">Mở ứng dụng desktop để kết nối Zalo.</p>}
      {active && <LogoutButton logout={() => disconnect()} />}
    </div>}
    {desktop && s.error && !open && <p className="zalo-settings-error" role="alert">{s.error}</p>}
    {s.sessionWarning && <p className="zalo-settings-error" role="status">{s.sessionWarning}</p>}
    {s.cleanupWarning && <div className="zalo-settings-error" role="alert">Có thể còn phiên cũ trong kho khóa. <button type="button" className="chat-secondary-button" onClick={() => void cleanupSessions()}>Thử xóa phiên cũ</button></div>}</>}
    {open && <dialog ref={dialog} className="key-dialog zalo-qr-dialog" aria-labelledby="zalo-dialog-title" onCancel={(e) => { e.preventDefault(); closeDialog(); }}>
      <button type="button" className="zalo-qr-close" aria-label="Đóng" onClick={closeDialog}>×</button>
      <h2 id="zalo-dialog-title">Kết nối Zalo cá nhân</h2>
      {s.qr && !s.error ? <><p>Quét mã QR bằng ứng dụng Zalo trên điện thoại.</p><img className="zalo-qr-image" src={s.qr} alt="Mã QR đăng nhập Zalo" /></> : loading ? <div className="zalo-qr-placeholder" role="status"><span className="zalo-qr-spinner" aria-hidden="true" />{s.status}</div> : <div className="zalo-qr-placeholder" role="status">{s.status}</div>}
      {(loading || s.qr || (s.error && s.deadline !== null)) && <p className="zalo-qr-countdown">Thời gian chờ: <strong aria-label={`Còn ${Math.floor(seconds / 60)} phút ${seconds % 60} giây`}>{countdown}</strong></p>}
      {s.error && <p className="zalo-qr-error" role="alert">{s.error}</p>}
      {(!loading && !s.qr && !active) && <button type="button" className="chat-secondary-button" onClick={connect}>Thử lại</button>}
      <div className="key-dialog-actions"><button type="button" className="chat-secondary-button" onClick={closeDialog}>Đóng</button></div>
    </dialog>}
  </div>;
}
const VIDEO = /\.(mp4|mov|webm|m4v)$/i;
async function fetchAttachment(thread: Pick<Message, 'threadId' | 'group'>, messageId: string): Promise<{ filename: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (model.status !== 'Đã kết nối · thử nghiệm') throw new Error('Zalo chưa kết nối.');
  const result = await invoke<{ filename: string; data: string; size: number }>('zalo_download_attachment', { threadId: thread.threadId, group: thread.group, messageId });
  if (typeof result.data !== 'string' || typeof result.filename !== 'string') throw new Error('Tệp trả về không hợp lệ.');
  const limit = VIDEO.test(result.filename) ? 64 * 1024 * 1024 : 8 * 1024 * 1024;
  if (result.data.length > Math.ceil(limit / 3) * 4 + 8) throw new Error('Tệp vượt giới hạn dung lượng.');
  const binary = atob(result.data);
  if (binary.length > limit) throw new Error('Tệp vượt giới hạn dung lượng.');
  return { filename: result.filename, bytes: Uint8Array.from(binary, (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer> };
}
export async function downloadZaloAttachment(thread: Pick<Message, 'threadId' | 'group'>, messageId: string): Promise<void> {
  const { filename, bytes } = await fetchAttachment(thread, messageId);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Videos play inline from a temporary object URL; the caller revokes it.
export async function loadZaloVideo(thread: Pick<Message, 'threadId' | 'group'>, messageId: string): Promise<string> {
  const { filename, bytes } = await fetchAttachment(thread, messageId);
  return URL.createObjectURL(new Blob([bytes], { type: /\.webm$/i.test(filename) ? 'video/webm' : /\.mov$/i.test(filename) ? 'video/quicktime' : 'video/mp4' }));
}

// Module-level so mini chat windows can send without the inbox being mounted.
export async function sendZaloText(thread: Pick<Message, 'threadId' | 'group'>, text: string, quoteId?: string, replyTo?: { sender: string; text: string }): Promise<boolean> {
  if (!text.trim() || model.sending || model.status !== 'Đã kết nối · thử nghiệm') return false;
  const requestId = crypto.randomUUID();
  const message: Message = { threadId: thread.threadId, group: thread.group, id: requestId, sender: 'Bạn', text, timestamp: String(Date.now()), self: true, ...(quoteId && replyTo ? { replyTo } : {}) };
  update({ sending: true });
  return new Promise<boolean>((resolve) => {
    pending.set(requestId, { message, resolve });
    void invoke('zalo_send', { threadId: thread.threadId, group: thread.group, text, requestId, quoteId: quoteId ?? null }).catch((e: unknown) => {
      pending.delete(requestId); update({ error: errorText(e), sending: false }); resolve(false);
    });
  });
}
export async function sendZaloFile(thread: Pick<Message, 'threadId' | 'group'>, file: File, width?: number, height?: number): Promise<boolean> {
  if (model.status !== 'Đã kết nối · thử nghiệm' || model.sending || !validChatFile(file)) return false;
  const owner = model.selectedAccount;
  let data: string;
  try {
    data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp.'));
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result.split(',')[1] ?? '') : reject(new Error('Không đọc được tệp.'));
      reader.readAsDataURL(file);
    });
  } catch { update({ error: 'Không đọc được tệp đã chọn.' }); return false; }
  if (!owner || owner !== model.selectedAccount || model.status !== 'Đã kết nối · thử nghiệm' || model.sending) return false;
  const requestId = crypto.randomUUID();
  const message: Message = { threadId: thread.threadId, group: thread.group, id: requestId, sender: 'Bạn', text: file.name, timestamp: String(Date.now()), self: true, kind: /\.(png|gif|jpe?g)$/i.test(file.name) ? 'image' : 'file' };
  update({ sending: true });
  return new Promise<boolean>((resolve) => {
    pending.set(requestId, { message, resolve, preview: file.name === 'voice.m4a' ? 'data:audio/mp4;base64,' + data : /\.gif$/i.test(file.name) ? 'data:image/gif;base64,' + data : file.name === 'sticker.png' ? 'data:image/png;base64,' + data : undefined });
    void invoke('zalo_send_file', { threadId: thread.threadId, group: thread.group, filename: file.name, data, width: width ?? null, height: height ?? null, requestId }).catch((e: unknown) => {
      pending.delete(requestId); update({ error: errorText(e), sending: false }); resolve(false);
    });
  });
}

export async function verifyDirect(threadId: string) {
  if (model.status !== 'Đã kết nối · thử nghiệm' || model.verifiedDirect.includes(threadId) || model.directVerification[threadId] === 'loading') return;
  const attempt = activeAttempt;
  update({ directVerification: { ...model.directVerification, [threadId]: 'loading' } });
  try {
    const alreadyVerified = await invoke<boolean>('zalo_verify_direct', { threadId });
    if (alreadyVerified && activeAttempt === attempt && model.status === 'Đã kết nối · thử nghiệm') { const directVerification = { ...model.directVerification }; delete directVerification[threadId]; update({ verifiedDirect: Array.from(new Set([...model.verifiedDirect, threadId])), directVerification }); }
  } catch {
    if (activeAttempt === attempt && model.status === 'Đã kết nối · thử nghiệm' && !model.verifiedDirect.includes(threadId)) update({ directVerification: { ...model.directVerification, [threadId]: 'DIRECT_LOCAL' } });
  }
}

export function useZaloThread(thread: Pick<Message, 'threadId' | 'group'>) {
  const s = useZalo();
  return { threadProfiles: s.threadProfiles, verifiedDirect: s.verifiedDirect, selectedAccount: s.selectedAccount, messages: s.messages.filter((m) => m.threadId === thread.threadId && m.group === thread.group), attachments: s.attachments, connected: s.status === 'Đã kết nối · thử nghiệm', sending: s.sending, error: s.error };
}

export function ZaloInbox({ onOpenSettings, visible = true }: { onOpenSettings: () => void; visible?: boolean }) {
  const s = useZalo();
  const [addingAccount, setAddingAccount] = useState(false);
  // Loads only the local cache; the OS keychain is touched only by an explicit connect action.
  useEffect(() => { if (hasNativeBridge()) void init().catch(() => {}); }, []);
  // Restoring reads the OS keychain, so it only runs on an explicit reconnect click; otherwise fall back to the QR page.
  function reconnect() {
    autoRestoreStarted = false;
    void autoRestore().catch(() => {}).then(() => { if (model.status !== 'Đã kết nối · thử nghiệm' && model.status !== 'Đang khôi phục kết nối…') onOpenSettings(); });
  }
  const send = sendZaloText;
  const sendFile = sendZaloFile;
  async function refreshGroups() {
    if (model.status !== 'Đã kết nối · thử nghiệm' || model.groupSync === 'loading') return;
    update({ groupSync: 'loading', groupSyncError: null });
    try { await invoke('zalo_groups_sync'); }
    catch { update({ groupSync: 'error' }); }
  }
  async function loadHistory(threadId: string) {
    if (model.status !== 'Đã kết nối · thử nghiệm' || model.history[threadId] === 'loading' || model.history[threadId] === 'partial' || !model.verifiedGroups.includes(threadId)) return;
    update({ history: { ...model.history, [threadId]: 'loading' } });
    try { await invoke('zalo_group_history', { threadId }); }
    catch { update({ history: { ...model.history, [threadId]: 'error' } }); }
  }
  return <><ConversationZaloPersonalView visible={visible} key={activeAttempt || 'offline'} onOpenSettings={reconnect} onAddAccount={() => setAddingAccount(true)} accounts={s.accounts} selectedAccount={s.selectedAccount} onSwitchAccount={switchAccount} otherAccounts={s.otherAccounts} friends={s.friends} accountAvatars={s.accountAvatars} onLoadAllAccounts={loadOtherAccounts} accountName={s.accountName} accountAvatar={s.accountAvatar} threadProfiles={s.threadProfiles} attachments={s.attachments} onDownloadAttachment={downloadZaloAttachment} onLoadVideo={loadZaloVideo} cacheStatus={s.cacheStatus} verifiedGroups={s.verifiedGroups} verifiedDirect={s.verifiedDirect} directVerification={s.directVerification} onVerifyDirect={verifyDirect} groups={s.groups} groupSync={s.groupSync} groupSyncError={s.groupSyncError} onRefreshGroups={refreshGroups} history={s.history} onSelectThread={(thread) => { update({ selectedThread: `${thread.group ? 'group' : 'user'}:${thread.threadId}` }); if (!thread.group) void verifyDirect(thread.threadId); }} onLoadHistory={loadHistory} status={s.status} messages={s.messages} sessionWarning={s.sessionWarning} notice={s.notice} error={hasNativeBridge() ? s.error : null} sending={s.sending} onSend={send} onSendFile={sendFile} />
    {visible && addingAccount && <ZaloConnect startOpen onClosed={() => setAddingAccount(false)} />}</>;
}
