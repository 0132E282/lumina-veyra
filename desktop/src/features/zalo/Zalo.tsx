import type { Sticker, StickerApi, StickerPack, StickerSection } from '@/features/inbox/stickers';
import { isZaloPopupAccountActive } from '@/features/inbox/zalo-attachment-scope';
import { ui } from '@/components/ui';
import { decodeTextPreview, MAX_TEXT_PREVIEW_BYTES, textPreviewFromBytes } from '@/features/inbox/txt-preview';
import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { ZaloSyncStatus } from '@/features/zalo/ZaloSyncStatus';
import { validChatFile } from '@/features/inbox/chat-file';
import { toMs } from '@/features/inbox/chat-time';
import { ConversationZaloPersonalView } from '@/features/inbox/ConversationZaloPersonalView';
import { chatMuted } from '@/features/inbox/notification-settings';
import { bubbleForIncoming } from '@/features/inbox/popup-chats';
import { receiveReaction } from '@/features/inbox/reactions';
import { receiveUndo } from '@/features/inbox/recalled';
import { receiveLocalMessage } from '@/features/inbox/thread-preferences';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { acceptsAttempt, statusAfterStop } from '@/features/zalo/attempt.mjs';
import { formatCountdown, remainingSeconds } from '@/features/zalo/countdown.mjs';
import { receiveDelivery } from '@/features/zalo/delivery-status.mjs';
import { DESKTOP_REQUIRED } from '@/features/zalo/desktop-only.mjs';
import { forgetThenStop } from '@/features/zalo/disconnect.mjs';
import { mergeGroupSnapshot } from '@/features/zalo/merge-groups.mjs';
import { mergeMessages } from '@/features/zalo/merge-messages.mjs';
import {
  accountsToRefresh,
  createPriorityQueue,
  otherOpenPlan,
  shouldLoadOnDemand,
} from '@/features/zalo/other-accounts.mjs';
import {
  activityEpoch,
  isUserIdle,
  lastUserActivityAt,
  shouldYieldToUser,
  touchUserActivity,
} from '@/features/zalo/user-activity.mjs';
import { isZaloSystemPlaceholder } from '@/features/zalo/system-placeholder.mjs';
import { deletePreviews, loadPreviews, savePreview } from '@/features/zalo/preview-store';
import { createSessionQueue } from '@/features/zalo/session-queue.mjs';
import { startZaloReadOnlySync, syncZaloReadOnly } from '@/features/inbox/read-only-sync';
import { hasNativeBridge, invoke, listenToZalo, listenToZaloBackground } from '@/features/zalo/transport';
import type { JsonValue } from '@/shared/json';
import { createStore } from '@/store/createStore';
import { useEffect, useRef, useState } from 'react';

type Message = {
  historical?: boolean;
  senderId?: string;
  mentions?: { uid: string; pos: number; len: number }[];
  threadId: string;
  group: boolean;
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  self: boolean;
  unsupported?: boolean;
  quotable?: boolean;
  replyTo?: { sender: string; text: string } | null;
  kind?: 'file' | 'image';
};
type Attachment = {
  kind: 'image' | 'file';
  filename: string;
  size: number | null;
  available: boolean;
  preview?: string;
  previewStatus?: 'loading' | 'error' | 'ready';
  textPreview?: { lines: string[]; truncated: boolean };
};
type ThreadProfile = {
  gender?: 'male' | 'female';
  name?: string;
  image?: string;
  /** Member portraits of a group without a picture, and its member count (a collage like the Zalo app's). */ collage?: string[];
  members?: number;
  /** Group that only admins may write in, and this account is not one (read from Zalo's group settings). */ sendRestricted?: boolean;
};
type AccountInfo = { id: string; name: string | null; connected: boolean };
type CachedSnapshot = {
  accountId?: string;
  accountName: string | null;
  statusText?: string | null;
  groups: { id: string; name: string | null }[];
  messages: Message[];
  avatars?: Record<string, string>;
};
const savedProfiles = (saved: CachedSnapshot): Record<string, ThreadProfile> =>
  Object.fromEntries(
    Object.entries(saved.avatars ?? {})
      .filter(
        ([key, image]) =>
          /^(user|group):\d{1,128}$/.test(key) &&
          image.length <= 180000 &&
          /^data:image\/(png|jpeg|webp);base64,/.test(image),
      )
      .map(([key, image]) => [key, { image }]),
  );
type ZaloEvent = {
  names?: JsonValue[];
  images?: JsonValue[];
  count?: number;
  messageIds?: string[];
  state?: string;
  gender?: string;
  sendRestricted?: boolean;
  actor?: string;
  emoji?: string;
  ids?: JsonValue[];
  attemptId?: string;
  cache?: CachedSnapshot;
  type: string;
  connected?: boolean;
  pendingSends?: boolean;
  kind?: string;
  image?: string;
  account?: string;
  message?: Message | string;
  requestId?: string;
  messageId?: string | null;
  groups?: { id: string; name: string | null }[];
  partial?: boolean;
  empty?: boolean;
  complete?: boolean;
  threadId?: string;
  group?: boolean;
  name?: string;
  filename?: string;
  size?: number | null;
  available?: boolean;
  messages?: Message[];
  deadline?: number;
  code?: string;
  profile?: { name?: string | null; statusText?: string | null } | null;
};
type Model = {
  phoneSync?: { state: string; count: number; code?: string } | null;
  messageSync?: { state: string; count: number } | null;
  friendNames: Record<string, string>;
  status: string;
  qr: string | null;
  messages: Message[];
  error: string | null;
  restoreFailed?: boolean;
  sending: boolean;
  deadline: number | null;
  accountName: string | null;
  accountStatusText: string | null;
  accountAvatar: string | null;
  threadProfiles: Record<string, ThreadProfile>;
  attachments: Record<string, Attachment>;
  groups: { id: string; name: string | null }[];
  groupSync: 'idle' | 'loading' | 'partial' | 'empty' | 'ready' | 'error';
  groupSyncError: string | null;
  groupSyncStartedAt: number | null;
  groupSyncAt: number | null;
  groupSyncNote: string | null;
  // Set only by a user-initiated connect; ZaloInbox asks once whether to sync after it connects.
  syncPromptAt: number | null;
  history: Record<string, 'loading' | 'done' | 'partial' | 'error'>;
  prefetch: { done: number; total: number } | null;
  directVerification: Record<string, string>;
  selectedThread: string;
  verifiedGroups: string[];
  verifiedDirect: string[];
  notice: string | null;
  sessionWarning: string | null;
  cleanupWarning: boolean;
  cacheStatus: 'loading' | 'ready' | 'none' | 'error';
  accounts: AccountInfo[];
  selectedAccount: string | null;
  friends: string[] | null;
  accountAvatars: Record<string, string>;
  otherAccounts: Record<
    string,
    {
      name: string | null;
      groups: { id: string; name: string | null }[];
      messages: Message[];
      /** Ảnh đã lưu của riêng tài khoản này. */
      attachments?: Record<string, Attachment>;
    }
  >;
  // "<account>|<u|g>:<thread>" -> trạng thái nạp riêng hội thoại của tài khoản khác.
  otherThreads: Record<string, 'loading' | 'done'>;
};
const modelStore = createStore<Model>('zalo', {
  status: 'Chưa kết nối',
  qr: null,
  messages: [],
  error: null,
  sending: false,
  deadline: null,
  accountName: null,
  accountStatusText: null,
  accountAvatar: null,
  threadProfiles: {},
  attachments: {},
  groups: [],
  groupSync: 'idle',
  groupSyncError: null,
  groupSyncStartedAt: null,
  groupSyncAt: null,
  groupSyncNote: null,
  syncPromptAt: null,
  history: {},
  prefetch: null,
  directVerification: {},
  selectedThread: '',
  verifiedGroups: [],
  verifiedDirect: [],
  notice: null,
  sessionWarning: null,
  cleanupWarning: false,
  cacheStatus: 'loading',
  accounts: [],
  selectedAccount: null,
  friends: null,
  friendNames: {},
  accountAvatars: {},
  otherAccounts: {},
  otherThreads: {},
});
type PendingMessage = {
  message: Message;
  preview?: string | null;
  /** Ảnh đi cùng cụm, theo đúng thứ tự gửi (sau ảnh đầu). */
  morePreviews?: string[];
  textPreview?: { lines: string[]; truncated: boolean };
  owner?: string;
  fileSize?: number;
  resolve: (sent: boolean) => void;
};
const pending = new Map<string, PendingMessage>();
let initialized: Promise<void> | null = null;
let activeAttempt: string | null = null;
const connectionQueue = createSessionQueue();
let initialCache: Promise<void> | null = null;
let autoRestoreStarted = false;
const syncPromptBtn =
  'inline-flex min-h-10 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-transparent px-[18px] text-base leading-tight font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus) max-[420px]:w-full';
// Hộp QR: khung trạng thái và nút trong hộp thoại.
const qrPlaceholder =
  'mx-auto my-[18px] flex aspect-square w-52 max-w-full shrink-0 flex-col items-center justify-center gap-3 rounded-lg border border-[#e4e7ec] p-4 text-base leading-normal text-[#475467] dark:border-[#475467] dark:text-[#cbd5e1]';
const qrButton = 'min-h-11! px-[18px]! py-2.5! text-base!';

function update(patch: Partial<Model>) {
  modelStore.patch(patch);
}
function groupThreadIds(messages: Message[]) {
  return new Set(messages.flatMap((message) => (message.group ? [message.threadId] : [])));
}
function mergeIncoming(incoming: Message[]) {
  const merged = mergeMessages(modelStore.get().messages, incoming, modelStore.get().selectedThread);
  const before = groupThreadIds(modelStore.get().messages);
  const after = groupThreadIds(merged);
  const history = { ...modelStore.get().history };
  for (const id of before) if (!after.has(id) && history[id] === 'partial') delete history[id];
  return { messages: merged, history };
}
const useZalo = () => modelStore.use();
// A user-initiated connect only counts for the sync prompt for this long (enough to scan a QR code).
const SYNC_PROMPT_WINDOW_MS = 5 * 60_000;
const SESSION_EXPIRED_ERROR = 'Phiên của tài khoản này đã hết hạn. Hãy thêm lại tài khoản bằng mã QR.';
// Tin lấy bù sau khi nối lại kết nối là tin cũ: không báo thông báo hay bong bóng cho chúng.
const GROUP_SYNC_STUCK_MS = 45_000;
const GROUP_SYNC_NOTE_MS = 8_000;
const PREFETCH_MAX = 15;
const PREFETCH_GAP_MS = 800;
const PREFETCH_WAIT_MS = 20_000;
const PREFETCH_MAX_ERRORS = 3;
let prefetchRunning = false;
let prefetchForce = false;
const prefetchedAccounts = new Set<string>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitForIdle = async (alive: () => boolean) => {
  while (alive() && !isUserIdle(lastUserActivityAt(), Date.now())) await sleep(500);
  return alive();
};
function pendingGroupHistory() {
  const start = modelStore.get();
  const withMessages = groupThreadIds(start.messages);
  return start.groups
    .map((group) => group.id)
    .filter((id) => start.verifiedGroups.includes(id) && !withMessages.has(id) && start.history[id] !== 'partial')
    .slice(0, PREFETCH_MAX);
}

async function prefetchGroup(id: string, alive: () => boolean, loadHistory: (id: string) => Promise<void>) {
  const epoch = activityEpoch();
  await loadHistory(id);
  const began = Date.now();
  while (
    alive() &&
    modelStore.get().history[id] === 'loading' &&
    Date.now() - began < PREFETCH_WAIT_MS &&
    !shouldYieldToUser(epoch, activityEpoch())
  )
    await sleep(200);
  // The user acted: stop waiting (the request may still finish on its own) and pause until idle again.
  if (shouldYieldToUser(epoch, activityEpoch()) && modelStore.get().history[id] === 'loading') return false;
  if (modelStore.get().history[id] === 'loading') update({ history: { ...modelStore.get().history, [id]: 'error' } });
  return true;
}

function consecutiveHistoryErrors(id: string, prior: number) {
  return modelStore.get().history[id] === 'error' ? prior + 1 : 0;
}

async function prefetchGroupHistory(account: string, loadHistory: (threadId: string) => Promise<void>) {
  const alive = () =>
    modelStore.get().status === 'Đã kết nối · thử nghiệm' && modelStore.get().selectedAccount === account;
  if (prefetchRunning || !alive()) return;
  prefetchRunning = true;
  try {
    const queue = pendingGroupHistory();
    let failures = 0;
    for (let index = 0; index < queue.length && alive(); index++) {
      // Yield to the user: start a group only once they have been idle, so the single worker stays free.
      if (!(await waitForIdle(alive))) break;
      update({ prefetch: { done: index + 1, total: queue.length } });
      const id = queue[index]!;
      if (!id) continue;
      if (!(await prefetchGroup(id, alive, loadHistory))) continue;
      failures = consecutiveHistoryErrors(id, failures);
      if (failures >= PREFETCH_MAX_ERRORS) break;
      await sleep(PREFETCH_GAP_MS);
    }
  } finally {
    prefetchRunning = false;
    update({ prefetch: null });
  }
}
const GROUP_SYNC_STUCK_MESSAGE = 'Đồng bộ nhóm quá lâu không phản hồi (hết thời gian chờ). Hãy thử lại.';
let groupNoteTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleGroupNoteClear() {
  if (groupNoteTimer != null) clearTimeout(groupNoteTimer);
  groupNoteTimer = setTimeout(() => update({ groupSyncNote: null }), GROUP_SYNC_NOTE_MS);
}
function attachmentKey(thread: Pick<Message, 'group' | 'threadId'>, messageId: string) {
  return `${thread.group ? 'group' : 'user'}:${thread.threadId}:${messageId}`;
}
function conversationKey(message: Pick<Message, 'group' | 'threadId'>) {
  return `${message.group ? 'group' : 'user'}:${message.threadId}`;
}
const FRESH_MESSAGE_MS = 120_000;
/** Thread pictures are only loaded for the account on screen. */
function senderAvatar(account: string, key: string): Record<string, string> {
  const { selectedAccount, threadProfiles } = modelStore.get();
  const image = account === selectedAccount ? threadProfiles[key]?.image : null;
  return image ? { avatar: image } : {};
}
let backgroundListening = false;
function initBackground() {
  if (backgroundListening) return;
  backgroundListening = true;
  void listenToZaloBackground<{ account?: string; message?: Message; preview?: Record<string, unknown> }>(
    ({ account, message, preview }) => {
      if (typeof account !== 'string' || !/^\d{1,128}$/.test(account)) return;
      if (preview) return receiveBackgroundImage(account, preview);
      if (
        !message ||
        typeof message !== 'object' ||
        typeof message.threadId !== 'string' ||
        (message.self && !message.historical) ||
        isZaloSystemPlaceholder(message.text)
      )
        return;
      const key = conversationKey(message);
      if (!message.historical) receiveLocalMessage(account + '|' + key, toMs(String(message.timestamp)));
      if (
        !message.historical &&
        !!modelStore.get().selectedAccount &&
        Date.now() - toMs(String(message.timestamp)) < FRESH_MESSAGE_MS &&
        !chatMuted('zalo:' + account, key)
      )
        void invoke('notifications_message', {
          accountId: 'zalo:' + account,
          eventId: message.id,
          sender: message.sender,
          text: message.text,
          ...senderAvatar(account, key),
        }).catch(() => {});
      loadOtherAccounts(account);
    },
  );
}
function handleReaction(event: ZaloEvent) {
  const { messageId, ...reaction } = event;
  receiveReaction(modelStore.get().selectedAccount ?? '', { ...reaction, ...(messageId && { messageId }) });
}

function handleUndo(event: ZaloEvent) {
  receiveUndo(modelStore.get().selectedAccount ?? '', event);
}

function storeSentPreview(event: ZaloEvent, message: PendingMessage) {
  if (message.preview) {
    const key = `${message.message.group ? 'group' : 'user'}:${message.message.threadId}:${event.messageId || message.message.id}`;
    if (modelStore.get().selectedAccount)
      void savePreview(modelStore.get().selectedAccount + ':' + key, message.preview);
    update({
      attachments: {
        ...modelStore.get().attachments,
        [key]: {
          kind: message.preview.startsWith('data:audio/') ? 'file' : 'image',
          filename: message.message.text,
          available: false,
          size: null,
          preview: message.preview,
          previewStatus: 'ready',
        },
      },
    });
  }
}

function storeAlbumPreviews(event: ZaloEvent, message: PendingMessage) {
  // Ảnh còn lại trong cụm: giữ bản đã gửi theo đúng mã tin Zalo trả về.
  const ids: unknown[] = Array.isArray(event.messageIds) ? event.messageIds : [];
  const owner = modelStore.get().selectedAccount;
  message.morePreviews?.forEach((preview, index) => {
    const id = ids[index + 1];
    if (!owner || typeof id !== 'string' || !/^\d{1,128}$/.test(id)) return;
    const key = `${message.message.group ? 'group' : 'user'}:${message.message.threadId}:${id}`;
    void savePreview(owner + ':' + key, preview);
    update({
      attachments: {
        ...modelStore.get().attachments,
        [key]: {
          kind: 'image',
          filename: 'Ảnh',
          available: false,
          size: null,
          preview,
          previewStatus: 'ready',
        },
      },
    });
  });
}

function storeSentTextPreview(event: ZaloEvent, message: PendingMessage) {
  if (message.textPreview && message.owner && message.owner === modelStore.get().selectedAccount) {
    const key = `${message.message.group ? 'group' : 'user'}:${message.message.threadId}:${event.messageId || message.message.id}`;
    const existing = modelStore.get().attachments[key];
    if (!existing || (existing.kind === 'file' && existing.filename === message.message.text)) {
      update({
        attachments: {
          ...modelStore.get().attachments,
          [key]: {
            ...existing,
            kind: 'file',
            filename: message.message.text,
            size: existing?.size ?? message.fileSize ?? null,
            available: existing?.available ?? false,
            textPreview: message.textPreview,
          },
        },
      });
    }
  }
}

function notifyIncomingMessage(message: Message) {
  const key = conversationKey(message);
  if (modelStore.get().selectedAccount)
    receiveLocalMessage(modelStore.get().selectedAccount + '|' + key, toMs(String(message.timestamp)));
  const name = message.group
    ? modelStore.get().groups.find((group) => group.id === message.threadId)?.name || `Nhóm ${message.threadId}`
    : message.sender || `Hội thoại ${message.threadId}`;
  if (
    !!modelStore.get().selectedAccount &&
    Date.now() - toMs(String(message.timestamp)) < FRESH_MESSAGE_MS &&
    !chatMuted('zalo:' + modelStore.get().selectedAccount, key)
  )
    bubbleForIncoming('zalo', {
      key: `zalo:${modelStore.get().selectedAccount}:${key}`,
      accountId: modelStore.get().selectedAccount!,
      channel: 'zalo',
      name,
      threadId: message.threadId,
      group: !!message.group,
      ...(modelStore.get().threadProfiles[key]?.image ? { avatar: modelStore.get().threadProfiles[key]!.image } : {}),
    });
}

function threadProfileChanges(event: ZaloEvent, prior: ThreadProfile): ThreadProfile {
  const name =
    event.type === 'thread_profile' && typeof event.name === 'string' && event.name.length <= 240
      ? event.name
      : prior.name;
  const image =
    event.type === 'thread_avatar' &&
    typeof event.image === 'string' &&
    event.image.length <= 180000 &&
    /^data:image\/(png|jpeg|webp);base64,/.test(event.image)
      ? event.image
      : prior.image;
  const gender =
    event.type === 'thread_avatar'
      ? prior.gender
      : !event.group && (event.gender === 'male' || event.gender === 'female')
        ? event.gender
        : null;
  const sendRestricted =
    event.type === 'thread_profile' && event.group && typeof event.sendRestricted === 'boolean'
      ? event.sendRestricted
      : prior.sendRestricted;
  return { name, image, ...(gender && { gender }), ...(sendRestricted != null && { sendRestricted }) };
}

function attachmentPreviewStatus(previous: Attachment | null, available: boolean) {
  if (previous?.preview) return 'ready';
  if (previous?.previewStatus === 'error') return 'error';
  return available ? 'loading' : 'error';
}

function retainedAttachments(previous: Attachment | null) {
  const current = modelStore.get().attachments;
  const retained = previous ? Object.keys(current) : Object.keys(current).slice(-99);
  return Object.fromEntries(retained.flatMap((id) => (current[id] ? [[id, current[id]] as const] : [])));
}

function isAttachmentPreview(previous: Attachment, image: string) {
  return previous.kind === 'image'
    ? /^data:image\/(png|gif|jpeg|webp);base64,/.test(image)
    : previous.filename === 'voice.m4a' && image.startsWith('data:audio/mp4;base64,');
}

function groupSyncSummary(count: number, before: number) {
  return `Đã đồng bộ ${count} nhóm${count > before && before > 0 ? ` (+${count - before} mới)` : ''}`;
}

function attachmentSize(size?: number | null) {
  return typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : null;
}

function handleAttachment(event: ZaloEvent) {
  if (!(
    modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
    typeof event.threadId === 'string' &&
    /^\d{1,128}$/.test(event.threadId) &&
    typeof event.group === 'boolean' &&
    typeof event.messageId === 'string' &&
    /^\d{1,128}$/.test(event.messageId)
  ))
    return;
  const key = attachmentKey({ group: event.group, threadId: event.threadId }, event.messageId);
  const previous = modelStore.get().attachments[key] ?? null;
  if (
    event.type === 'attachment' &&
    (event.kind === 'file' || event.kind === 'image') &&
    typeof event.filename === 'string' &&
    event.filename.length <= 360 &&
    typeof event.available === 'boolean'
  ) {
    update({
      attachments: {
        ...retainedAttachments(previous),
        [key]: {
          kind: event.kind,
          filename: event.filename,
          size: attachmentSize(event.size),
          available: event.available,
          preview: previous?.preview,
          ...(event.kind === 'file' && event.filename === previous?.filename && { textPreview: previous.textPreview }),
          ...(event.kind === 'image' && {
            previewStatus: attachmentPreviewStatus(previous, event.available),
          }),
        },
      },
    });
  } else if (
    event.type === 'attachment_preview' &&
    previous &&
    typeof event.image === 'string' &&
    event.image.length <= 1398200 &&
    isAttachmentPreview(previous, event.image)
  ) {
    if (modelStore.get().selectedAccount) void savePreview(modelStore.get().selectedAccount + ':' + key, event.image);
    update({
      attachments: {
        ...modelStore.get().attachments,
        [key]: { ...previous, preview: event.image, previewStatus: 'ready' },
      },
    });
  } else if (event.type === 'attachment_preview_error' && previous?.kind === 'image')
    update({ attachments: { ...modelStore.get().attachments, [key]: { ...previous, previewStatus: 'error' } } });
}

function handleThreadProfile(event: ZaloEvent) {
  if (!(
    modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
    typeof event.threadId === 'string' &&
    /^\d{1,128}$/.test(event.threadId) &&
    typeof event.group === 'boolean'
  ))
    return;
  const key = `${event.group ? 'group' : 'user'}:${event.threadId}`;
  const verified = event.group
    ? modelStore.get().verifiedGroups.includes(event.threadId)
    : modelStore.get().verifiedDirect.includes(event.threadId);
  const groupMember =
    !event.group &&
    modelStore.get().messages.some((message) => message.group && !message.self && message.senderId === event.threadId);
  if (verified || groupMember) {
    const prior = modelStore.get().threadProfiles[key] ?? {};
    update({
      threadProfiles: {
        ...modelStore.get().threadProfiles,
        [key]: threadProfileChanges(event, prior),
      },
    });
  }
}

function handleDisconnected() {
  const unconfirmed = pending.size > 0;
  const result = statusAfterStop(modelStore.get().status, modelStore.get().error, unconfirmed);
  pending.forEach((item) => item.resolve(false));
  pending.clear();
  update({
    ...result,
    qr: null,
    sending: false,
    verifiedGroups: [],
    verifiedDirect: [],
    directVerification: {},
    accountName: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountName : null,
    accountStatusText: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountStatusText : null,
    accountAvatar: null,
    threadProfiles: {},
    attachments: {},
  });
}

type ZaloEventHandler = (event: ZaloEvent) => void;

const transportEvents: Readonly<Record<string, ZaloEventHandler>> = {
  reattach(event) {
    if (!event.attemptId) return;
    activeAttempt = event.attemptId;
    update({
      status: event.connected ? 'Đã kết nối · thử nghiệm' : 'Đang tạo mã QR…',
      notice: event.pendingSends
        ? 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.'
        : null,
    });
  },
  reattach_partial() {
    update({ sessionWarning: 'Một phần sự kiện trong phiên đã bị bỏ lỡ; danh sách và lịch sử có thể chưa đầy đủ.' });
  },
  reattach_pending() {
    update({ notice: 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.' });
  },
  transport_error() {
    update({
      error: 'Mất kết nối hoặc bỏ lỡ sự kiện từ dịch vụ Zalo cục bộ. Hãy tải lại trang và kiểm tra trạng thái.',
    });
  },
};

const sendErrors: Record<string, string> = {
  SESSION: 'Tài khoản chưa kết nối nên chưa gửi được. Kết nối lại rồi thử lại.',
  VOICE: 'Zalo không nhận đoạn ghi âm này. Hãy ghi lại một đoạn ngắn hơn.',
  QUOTE: 'Không trích dẫn được tin này. Bỏ phần trả lời rồi gửi lại.',
};

function sendErrorMessage(code = '') {
  if (Object.hasOwn(sendErrors, code)) return sendErrors[code]!;
  return 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.';
}

const accountEvents: Readonly<Record<string, ZaloEventHandler>> = {
  reaction: handleReaction,
  reaction_error: handleReaction,
  undo: handleUndo,
  undo_error: handleUndo,
  delivery(event) {
    if (modelStore.get().selectedAccount && event.threadId)
      receiveDelivery(modelStore.get().selectedAccount!, {
        threadId: event.threadId,
        group: event.group,
        messageIds: event.messageIds,
        state: event.state,
      });
  },
  phone_sync(event) {
    if (!(event.state && typeof event.count === 'number')) return;
    update({ phoneSync: { state: event.state, count: event.count, code: event.code } });
    if (event.count && ['done', 'partial'].includes(event.state)) loadSelectedHistory();
  },
  message_sync(event) {
    if (!(event.state && typeof event.count === 'number')) return;
    update({ messageSync: { state: event.state, count: event.count } });
  },
  login(event) {
    if ((event.kind === 'started' || event.kind === 'restoring') && typeof event.deadline === 'number')
      update({ deadline: event.deadline });
    else if (event.kind === 'qr' && event.image?.startsWith('data:image/png;base64,') && event.image.length < 2_000_000)
      update({ qr: event.image, status: 'Quét mã QR bằng Zalo', error: null, messages: [] });
    else if (event.kind === 'scanned') update({ status: 'Đã quét, chờ xác nhận', qr: null });
    else if (event.kind === 'expired' || event.kind === 'declined')
      update({ status: 'Mã QR hết hạn hoặc bị từ chối', qr: null, syncPromptAt: null });
  },
  profile(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm')) return;
    update({
      accountName: typeof event.profile?.name === 'string' ? event.profile.name : modelStore.get().accountName,
      accountStatusText:
        event.profile && 'statusText' in event.profile
          ? (event.profile.statusText ?? '')
          : modelStore.get().accountStatusText,
    });
  },
  avatar(event) {
    if (!(
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      typeof event.image === 'string' &&
      event.image.length <= 1_398_200 &&
      /^data:image\/(png|jpeg|webp);base64,/.test(event.image)
    ))
      return;
    const image = event.image;
    const selected = modelStore.get().selectedAccount;
    const owner =
      typeof event.account === 'string' && /^\d{1,128}$/.test(event.account) ? event.account : (selected ?? null);
    update({
      ...(!owner || owner === selected ? { accountAvatar: image } : {}),
      ...(owner ? { accountAvatars: { ...modelStore.get().accountAvatars, [owner]: image } } : {}),
    });
    if (owner) void savePreview(`avatar:${owner}`, image);
  },
  attachment: handleAttachment,
  attachment_preview: handleAttachment,
  attachment_preview_error: handleAttachment,
  thread_profile: handleThreadProfile,
  thread_avatar: handleThreadProfile,
  thread_collage(event) {
    if (!(
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.group === true &&
      typeof event.threadId === 'string' &&
      /^\d{1,128}$/.test(event.threadId) &&
      Array.isArray(event.images)
    ))
      return;
    const images = event.images
      .filter(
        (entry: JsonValue): entry is string =>
          typeof entry === 'string' && entry.length <= 60000 && /^data:image\/(png|jpeg|webp);base64,/.test(entry),
      )
      .slice(0, 3);
    const key = `group:${event.threadId}`;
    if (images.length >= 2 && modelStore.get().verifiedGroups.includes(event.threadId))
      update({
        threadProfiles: {
          ...modelStore.get().threadProfiles,
          [key]: {
            ...modelStore.get().threadProfiles[key],
            collage: images,
            ...(typeof event.count === 'number' && event.count > 0 && event.count <= 100000
              ? { members: event.count }
              : {}),
          },
        },
      });
  },
  friend_names(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && Array.isArray(event.names))) return;
    const names: Record<string, string> = {};
    for (const entry of event.names.slice(0, 1500)) {
      if (
        entry &&
        typeof entry === 'object' &&
        !Array.isArray(entry) &&
        typeof entry.id === 'string' &&
        /^\d{1,128}$/.test(entry.id) &&
        typeof entry.name === 'string' &&
        entry.name.length <= 120
      )
        names[entry.id] = entry.name;
    }
    update({ friendNames: names });
  },
  friends(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && Array.isArray(event.ids))) return;
    update({
      friends: event.ids.filter((id): id is string => typeof id === 'string' && /^\d{1,128}$/.test(id)).slice(0, 5000),
    });
  },
  connected() {
    void invoke('zalo_restore_background').catch(() => {});
    if (!(modelStore.get().status !== 'Đã kết nối · thử nghiệm')) return;
    (update({
      status: 'Đã kết nối · thử nghiệm',
      qr: null,
      deadline: null,
      accountName: null,
      accountStatusText: null,
      accountAvatar: null,
      threadProfiles: {},
      attachments: {},
      groups: [],
      messages: [],
      history: {},
      directVerification: {},
      selectedThread: '',
      verifiedGroups: [],
      verifiedDirect: [],
      notice: null,
      friends: null,
      friendNames: {},
    }),
      void loadAccounts(),
      setTimeout(() => void loadAccounts(), 2500));
  },
  message(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.message && typeof event.message !== 'string'))
      return;
    const message = event.message;
    if (!message.historical && !message.self && typeof message.threadId === 'string') {
      notifyIncomingMessage(message);
    }
    update({
      ...mergeIncoming([event.message]),
      ...(event.message.group
        ? { verifiedGroups: Array.from(new Set([...modelStore.get().verifiedGroups, event.message.threadId])) }
        : { verifiedDirect: Array.from(new Set([...modelStore.get().verifiedDirect, event.message.threadId])) }),
      notice: null,
    });
  },
  cache(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.cache)) return;
    (update({
      accountName: modelStore.get().accountName ?? event.cache.accountName,
      accountStatusText: modelStore.get().accountStatusText ?? event.cache.statusText ?? null,
      groups: event.cache.groups,
      messages: mergeMessages(modelStore.get().messages, event.cache.messages, modelStore.get().selectedThread),
      cacheStatus: 'ready',
    }),
      void hydratePreviews(event.cache.messages));
  },
  cache_error() {
    update({ cacheStatus: 'error' });
  },
  session_warning() {
    update({ sessionWarning: 'Không lưu được phiên vào kho khóa. Lần sau cần quét mã QR.' });
  },
  session_cleanup_warning() {
    update({ cleanupWarning: true });
  },
  session_cleanup_ok() {
    update({ cleanupWarning: false });
  },
  groups_loading() {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm')) return;
    update({ groupSync: 'loading', groupSyncError: null, groupSyncStartedAt: Date.now() });
  },
  groups(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && Array.isArray(event.groups))) return;
    const merged = mergeGroupSnapshot(modelStore.get().groups, modelStore.get().verifiedGroups, event.groups);
    const done = event.complete !== false;
    const count = merged.groups?.length ?? event.groups.length;
    const before = modelStore.get().groups.length;
    update({
      ...merged,
      groupSync: !done ? 'loading' : event.empty ? 'empty' : 'partial',
      ...(done
        ? {
            groupSyncStartedAt: null,
            groupSyncAt: Date.now(),
            groupSyncNote: groupSyncSummary(count, before),
          }
        : {}),
    });
    if (done) scheduleGroupNoteClear();
  },
  groups_error(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm')) return;
    update({
      groupSync: 'error',
      groupSyncStartedAt: null,
      groupSyncNote: null,
      groupSyncError:
        event.code === 'group_timeout'
          ? 'Zalo phản hồi quá chậm (GROUPS_TIMEOUT). Hãy thử đồng bộ lại.'
          : event.code === 'group_response_invalid'
            ? 'Zalo trả dữ liệu nhóm không đúng định dạng (GROUPS_FORMAT); danh sách cũ được giữ lại.'
            : 'Không tải được nhóm từ Zalo (GROUPS_REQUEST). Kiểm tra kết nối và thử lại.',
    });
  },
  direct_verified(event) {
    if (!(
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId &&
      /^\d{1,128}$/.test(event.threadId)
    ))
      return;
    const directVerification = { ...modelStore.get().directVerification };
    delete directVerification[event.threadId];
    update({
      verifiedDirect: Array.from(new Set([...modelStore.get().verifiedDirect, event.threadId])),
      directVerification,
    });
  },
  direct_verify_error(event) {
    if (!(
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId &&
      !modelStore.get().verifiedDirect.includes(event.threadId)
    ))
      return;
    update({
      directVerification: {
        ...modelStore.get().directVerification,
        [event.threadId]: event.code || 'DIRECT_REQUEST',
      },
    });
  },
  group_history(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.threadId && Array.isArray(event.messages)))
      return;
    const merged = mergeIncoming(event.messages);
    const retained = merged.messages.some((message) => message.group && message.threadId === event.threadId);
    update({
      ...merged,
      history: { ...merged.history, [event.threadId]: event.messages.length && !retained ? 'error' : 'loading' },
    });
  },
  group_history_done(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.threadId)) return;
    update({ history: { ...modelStore.get().history, [event.threadId]: 'done' } });
  },
  group_history_error(event) {
    if (!(modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.threadId)) return;
    update({ history: { ...modelStore.get().history, [event.threadId]: 'error' } });
  },
  sticker_suggestions(event) {
    const { keyword, items } = event as unknown as { keyword: string; items: Sticker[] };
    stickerWaits.get(keyword)?.forEach((resolve) => resolve(items));
    stickerWaits.delete(keyword);
  },
  sent(event) {
    if (!event.requestId) return;
    const message = pending.get(event.requestId);
    pending.delete(event.requestId);
    if (message) {
      storeSentPreview(event, message);
      storeAlbumPreviews(event, message);
      storeSentTextPreview(event, message);
      message.resolve(true);
      const canPlace = !!event.messageId || !!message.message.kind;
      update({
        ...(canPlace ? mergeIncoming([{ ...message.message, id: event.messageId || message.message.id }]) : {}),
        notice: canPlace ? null : 'Đã gửi; tin nhắn có thể xuất hiện khi đồng bộ.',
        error: null,
        sending: false,
      });
    }
  },
  send_error(event) {
    if (event.requestId) {
      pending.get(event.requestId)?.resolve(false);
      pending.delete(event.requestId);
    }
    update({
      error: sendErrorMessage(event.code),
      sending: false,
    });
  },
  error(event) {
    update({
      status: 'Kết nối thất bại',
      restoreFailed: event.code === 'restore_failed',
      syncPromptAt: null,
      qr: null,
      accountName: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountName : null,
      accountStatusText: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountStatusText : null,
      accountAvatar: null,
      threadProfiles: {},
      attachments: {},
      deadline: event.code === 'timeout' ? modelStore.get().deadline : null,
      error: typeof event.message === 'string' ? event.message : 'Lỗi kết nối',
    });
  },
  disconnected: handleDisconnected,
  stopped: handleDisconnected,
};

function receiveZaloEvent(event: ZaloEvent) {
  if (Object.hasOwn(transportEvents, event.type)) {
    transportEvents[event.type]?.(event);
    return;
  }
  if (!acceptsAttempt(activeAttempt, event.attemptId)) return;
  if (Object.hasOwn(accountEvents, event.type)) accountEvents[event.type]?.(event);
}

function init() {
  initBackground();
  initialized ??= listenToZalo<ZaloEvent>(receiveZaloEvent)
    .then(() => {
      initialCache = invoke<CachedSnapshot | null>('zalo_cached_load')
        .then((saved) => {
          if (modelStore.get().status === 'Chưa kết nối')
            update(
              saved
                ? {
                    accountName: saved.accountName,
                    accountStatusText: saved.statusText ?? null,
                    groups: saved.groups,
                    messages: mergeMessages([], saved.messages),
                    threadProfiles: savedProfiles(saved),
                    cacheStatus: 'ready',
                  }
                : { cacheStatus: 'none' },
            );
          else if (modelStore.get().status === 'Đã kết nối · thử nghiệm' && saved)
            update({
              threadProfiles: { ...savedProfiles(saved), ...modelStore.get().threadProfiles },
              accountName: modelStore.get().accountName ?? saved.accountName,
              accountStatusText: modelStore.get().accountStatusText ?? saved.statusText ?? null,
              groups: mergeGroupSnapshot(saved.groups, modelStore.get().verifiedGroups, modelStore.get().groups).groups,
              messages: mergeMessages(modelStore.get().messages, saved.messages, modelStore.get().selectedThread),
              cacheStatus: 'ready',
            });
          if (saved) void hydratePreviews(saved.messages);
          if (saved?.accountId && !modelStore.get().selectedAccount) update({ selectedAccount: saved.accountId });
          return loadAccounts();
        })
        .catch(() => {
          if (modelStore.get().status === 'Chưa kết nối') update({ cacheStatus: 'error' });
        });
    })
    .catch((error: Error | string) => {
      initialized = null;
      throw error;
    });
  return initialized;
}
function errorText<Thrown>(failure: Thrown): string {
  return !hasNativeBridge()
    ? DESKTOP_REQUIRED
    : typeof failure === 'string'
      ? failure
      : failure instanceof Error
        ? failure.message
        : 'Không thể sử dụng Zalo trong môi trường này.';
}
function cleanAccounts(accounts: AccountInfo[]) {
  return accounts
    .filter((accountInfo) => typeof accountInfo?.id === 'string' && /^\d{1,128}$/.test(accountInfo.id))
    .slice(0, 100)
    .map((accountInfo) => ({
      id: accountInfo.id,
      name: typeof accountInfo.name === 'string' ? accountInfo.name : null,
      connected: accountInfo.connected === true,
    }));
}

function duplicateAvatarKeys(saved: Record<string, string>) {
  // Hai tài khoản thật không thể cùng ảnh: nhóm trùng là dữ liệu hỏng đã lưu từ trước, bỏ và xóa khỏi kho.
  const keysByImage = new Map<string, string[]>();
  for (const [key, image] of Object.entries(saved)) keysByImage.set(image, [...(keysByImage.get(image) ?? []), key]);
  const corrupt = new Set<string>();
  for (const keys of keysByImage.values()) if (keys.length >= 2) keys.forEach((key) => corrupt.add(key));
  return corrupt;
}

async function accountAvatars(clean: AccountInfo[]) {
  const saved = await loadPreviews(clean.map((item) => `avatar:${item.id}`));
  const corrupt = duplicateAvatarKeys(saved);
  if (corrupt.size) void deletePreviews([...corrupt]);
  const avatars = { ...modelStore.get().accountAvatars };
  for (const item of clean) {
    const image = saved[`avatar:${item.id}`];
    if (image && !corrupt.has(`avatar:${item.id}`)) avatars[item.id] = image;
  }
  return avatars;
}

export async function loadAccounts() {
  try {
    const accounts = await invoke<AccountInfo[]>('zalo_accounts');
    if (!Array.isArray(accounts)) return;
    const clean = cleanAccounts(accounts);
    // Nhiều tài khoản chạy cùng lúc (một ở phía trước, còn lại chạy nền): tài khoản đang hiện là tài khoản đã chọn, không phải tài khoản chạy đầu tiên.
    const running = clean.filter((item) => item.connected);
    const connected =
      running.find((item) => item.id === modelStore.get().selectedAccount) ??
      (running.length === 1 ? running[0] : null);
    const avatars = await accountAvatars(clean);
    if (connected && connected.id === modelStore.get().selectedAccount && modelStore.get().accountAvatar) {
      avatars[connected.id] = modelStore.get().accountAvatar!;
      void savePreview(`avatar:${connected.id}`, modelStore.get().accountAvatar!);
    }
    // Giữ lựa chọn hiện tại nếu còn trong danh sách (kể cả chưa kết nối); chỉ tự chọn khi chưa chọn hoặc đã bị xóa.
    const keepSelected = clean.some((item) => item.id === modelStore.get().selectedAccount);
    update({
      accounts: clean,
      accountAvatars: avatars,
      ...(connected && !keepSelected ? { selectedAccount: connected.id } : {}),
    });
  } catch {
    /* The list is a convenience; keep the previous one. */
  }
}
// Cached snapshots of other accounts for the "all accounts" view. Loaded ONLY on a user action (opening a thread of
// that account); never preloaded or synced in bulk. Source: local SQLite cache (zalo_cached_load); kept in RAM only.
// A new message only marks an already-loaded account stale; refresh touches already-loaded accounts only.
const OTHERS_TTL_MS = 60_000;
const OTHERS_DEBOUNCE_MS = 1_500;
const OTHER_THREAD_LIMIT = 200;
const otherLoadedAt = new Map<string, number>();
const otherFull = new Set<string>();
const otherStale = new Set<string>();
const otherInflight = new Set<string>();
const otherQueue = createPriorityQueue(2);
let othersTimer: ReturnType<typeof setTimeout> | null = null;
const perfOn = () => !!globalThis.localStorage?.getItem('lumina.debug.perf');
// changed: a message arrived for that account (ignored unless the user already loaded it). No argument: refresh loaded ones.
function loadOtherAccounts(changed?: string) {
  if (!hasNativeBridge()) return;
  if (changed) {
    if (!otherFull.has(changed)) return;
    otherStale.add(changed);
  }
  if (othersTimer) return;
  othersTimer = setTimeout(
    () => {
      othersTimer = null;
      refreshOtherAccounts();
    },
    changed ? OTHERS_DEBOUNCE_MS : 0,
  );
}
function mergeOther(id: string, saved: CachedSnapshot) {
  const previous = modelStore.get().otherAccounts[id];
  update({
    otherAccounts: {
      ...modelStore.get().otherAccounts,
      [id]: {
        name: saved.accountName ?? previous?.name ?? null,
        groups: saved.groups ?? previous?.groups ?? [],
        messages: mergeMessages(previous?.messages ?? [], saved.messages),
        attachments: previous?.attachments,
      },
    },
  });
  void hydrateOther(id, saved.messages);
}
const savedImage = (preview: string): Attachment => ({
  kind: 'image',
  filename: 'Ảnh Zalo',
  size: null,
  available: false,
  preview,
  previewStatus: 'ready',
});
function addOtherImages(id: string, images: Record<string, Attachment>) {
  const account = modelStore.get().otherAccounts[id];
  if (!account || !Object.keys(images).length) return;
  update({
    otherAccounts: {
      ...modelStore.get().otherAccounts,
      [id]: { ...account, attachments: { ...account.attachments, ...images } },
    },
  });
}
function restoreCachedAccount(saved: CachedSnapshot | null) {
  update(
    saved
      ? {
          accountName: saved.accountName,
          accountStatusText: saved.statusText ?? null,
          groups: saved.groups,
          messages: mergeMessages([], saved.messages),
          threadProfiles: savedProfiles(saved),
          cacheStatus: 'ready',
        }
      : { cacheStatus: 'none' },
  );
  if (saved) void hydratePreviews(saved.messages);
}

function imageKeys(messages: Message[]) {
  return messages
    .filter((message) => message.kind === 'image')
    .slice(-100)
    .map((message) => `${message.group ? 'group' : 'user'}:${message.threadId}:${message.id}`);
}

async function hydrateOther(id: string, messages: Message[]) {
  const keys = imageKeys(messages);
  if (!keys.length) return;
  const found = await loadPreviews(keys.map((key) => id + ':' + key));
  addOtherImages(
    id,
    Object.fromEntries(
      keys.flatMap((key) => (found[id + ':' + key] ? [[key, savedImage(found[id + ':' + key]!)]] : [])),
    ),
  );
}
/** Ảnh tới khi tài khoản đang chạy nền: lưu theo đúng tài khoản để mở ra vẫn còn. */
function receiveBackgroundImage(account: string, event: Record<string, unknown>) {
  const { threadId, group, messageId, image } = event;
  if (
    typeof threadId !== 'string' ||
    !/^\d{1,128}$/.test(threadId) ||
    typeof group !== 'boolean' ||
    typeof messageId !== 'string' ||
    !/^\d{1,128}$/.test(messageId) ||
    typeof image !== 'string' ||
    image.length > 1_398_200 ||
    !/^data:image\/(png|gif|jpeg|webp);base64,/.test(image)
  )
    return;
  const key = `${group ? 'group' : 'user'}:${threadId}:${messageId}`;
  void savePreview(account + ':' + key, image);
  if (account !== modelStore.get().selectedAccount) return addOtherImages(account, { [key]: savedImage(image) });
  // Người dùng vừa chuyển sang đúng tài khoản này.
  const current = modelStore.get().attachments;
  if (!current[key]?.preview) update({ attachments: { ...current, [key]: savedImage(image) } });
}
function pruneOtherAccounts(ids: Set<string>) {
  for (const id of [...otherFull]) if (!ids.has(id)) otherFull.delete(id);
  const current = modelStore.get().otherAccounts;
  const keep = Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)));
  if (Object.keys(keep).length !== Object.keys(current).length) update({ otherAccounts: keep });
}

function refreshOtherAccounts() {
  const known = modelStore.get().accounts.map((accountInfo) => accountInfo.id);
  pruneOtherAccounts(new Set(known));
  for (const id of accountsToRefresh({
    loaded: [...otherFull],
    selected: modelStore.get().selectedAccount,
    known,
    stale: otherStale,
    loadedAt: otherLoadedAt,
    now: Date.now(),
    ttlMs: OTHERS_TTL_MS,
  }))
    loadAccountOnDemand(id);
}
// Full snapshot of ONE account, requested by the user. Deduped (one in flight) and reused for 60 seconds.
function loadAccountOnDemand(id: string) {
  if (!hasNativeBridge() || !/^\d{1,128}$/.test(id)) return;
  if (
    !shouldLoadOnDemand({
      id,
      selected: modelStore.get().selectedAccount,
      inflight: otherInflight,
      loaded: otherFull,
      stale: otherStale,
      loadedAt: otherLoadedAt,
      now: Date.now(),
      ttlMs: OTHERS_TTL_MS,
    })
  )
    return;
  otherInflight.add(id);
  otherStale.delete(id);
  void otherQueue
    .enqueue(
      'full:' + id,
      async () => {
        const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
        if (saved && Array.isArray(saved.messages) && id !== modelStore.get().selectedAccount) {
          mergeOther(id, saved);
          otherFull.add(id);
          otherLoadedAt.set(id, Date.now());
        }
      },
      'low',
    )
    .catch(() => {
      /* Skip an unreadable account; opening it again retries. */
    })
    .finally(() => otherInflight.delete(id));
}
// Open a thread of another account (user click): load just that thread first (200 latest messages, high priority),
// then this account's full snapshot once in the background. Other accounts are never touched.
export function openOtherThread(account: string, threadKey: string, startedAt = performance.now()) {
  if (!/^\d{1,128}$/.test(account) || !/^[ug]:\d{1,128}$/.test(threadKey)) return;
  const stateKey = account + '|' + threadKey;
  const [kind, threadId] = threadKey.split(':');
  const model = modelStore.get();
  const count = (model.otherAccounts[account]?.messages ?? []).filter(
    (message) => message.threadId === threadId && message.group === (kind === 'g'),
  ).length;
  if (!hasNativeBridge()) {
    if (model.otherThreads[stateKey] !== 'done')
      update({ otherThreads: { ...model.otherThreads, [stateKey]: 'done' } });
    return;
  }
  if (otherOpenPlan({ threadMessages: count, threadLoaded: model.otherThreads[stateKey] === 'done' }) === 'none') {
    loadAccountOnDemand(account);
    return;
  }
  if (model.otherThreads[stateKey] === 'loading') return;
  update({ otherThreads: { ...model.otherThreads, [stateKey]: 'loading' } });
  void otherQueue
    .enqueue(
      'thr:' + stateKey,
      async () => {
        const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', {
          account,
          thread: threadKey,
          limit: OTHER_THREAD_LIMIT,
        });
        if (
          saved &&
          Array.isArray(saved.messages) &&
          saved.messages.length &&
          account !== modelStore.get().selectedAccount
        )
          mergeOther(account, saved);
      },
      'high',
    )
    .catch(() => {
      /* Treated as empty below: the user sees the empty state, never a blank area. */
    })
    .finally(() => {
      update({ otherThreads: { ...modelStore.get().otherThreads, [stateKey]: 'done' } });
      if (perfOn())
        console.debug('[perf] zalo other thread ready', stateKey, Math.round(performance.now() - startedAt) + 'ms');
      loadAccountOnDemand(account);
    });
}
// Native restore acknowledges startup first. The worker can still reject the session later.
function useRestoreOrScan(state: Model, scan: () => void) {
  const pendingScan = useRef<{ account: string; attempt: string | null } | null>(null);
  const needsScan =
    state.error === SESSION_EXPIRED_ERROR || (state.status === 'Kết nối thất bại' && state.restoreFailed === true);
  useEffect(() => {
    const request = pendingScan.current;
    if (!request || state.status === 'Đang khôi phục kết nối…') return;
    pendingScan.current = null;
    if (
      needsScan &&
      state.selectedAccount === request.account &&
      (activeAttempt === request.attempt || (activeAttempt === null && state.error === SESSION_EXPIRED_ERROR))
    )
      scan();
  }, [state.status, state.selectedAccount, state.error, needsScan, scan]);

  return (account: string) => {
    if (state.selectedAccount === account && needsScan) return scan();
    update({ syncPromptAt: Date.now() });
    void switchAccount(account);
    pendingScan.current = { account, attempt: activeAttempt };
  };
}

export function switchAccount(id: string): Promise<void> {
  touchUserActivity();
  if (
    !hasNativeBridge() ||
    !/^\d{1,128}$/.test(id) ||
    (id === modelStore.get().selectedAccount &&
      modelStore.get().status !== 'Chưa kết nối' &&
      modelStore.get().status !== 'Kết nối thất bại' &&
      modelStore.get().status !== 'Đã ngắt kết nối')
  )
    return Promise.resolve();
  const current = connectionQueue.next();
  const attemptId = crypto.randomUUID();
  activeAttempt = attemptId;
  autoRestoreStarted = true;
  pending.forEach((item) => item.resolve(false));
  pending.clear();
  // Dữ liệu đã nạp nền của tài khoản này hiện ngay; bản đầy đủ từ SQLite thay thế sau.
  const preloaded = modelStore.get().otherAccounts[id];
  update({
    status: 'Đang khôi phục kết nối…',
    restoreFailed: false,
    qr: null,
    error: null,
    deadline: null,
    selectedAccount: id,
    messageSync: null,
    phoneSync: null,
    friends: null,
    friendNames: {},
    messages: preloaded?.messages ?? [],
    attachments: {},
    groups: preloaded?.groups ?? [],
    groupSync: 'idle',
    history: {},
    directVerification: {},
    selectedThread: '',
    verifiedGroups: [],
    verifiedDirect: [],
    threadProfiles: {},
    accountName: null,
    accountStatusText: null,
    accountAvatar: null,
    notice: null,
    sessionWarning: null,
    sending: false,
    cacheStatus: preloaded ? 'ready' : 'loading',
  });
  return connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      // Settings can open before the inbox: without the listener, worker errors never reach the screen.
      await init();
      const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
      if (!connectionQueue.current(current)) return;
      restoreCachedAccount(saved);
      const started = await invoke<boolean>('zalo_restore', { attemptId, account: id });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({
          status: 'Chưa kết nối',
          syncPromptAt: null,
          error: SESSION_EXPIRED_ERROR,
        });
      }
    } catch (error) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', syncPromptAt: null, error: errorText(error) });
      }
    }
  });
}
// The global snapshot can omit older messages of the selected thread.
function loadSelectedHistory() {
  const { selectedAccount: account, selectedThread } = modelStore.get();
  const attempt = activeAttempt;
  if (!account || !/^(user|group):[0-9]+$/.test(selectedThread)) return;
  const thread = selectedThread.replace(/^user:/, 'u:').replace(/^group:/, 'g:');
  void invoke<CachedSnapshot | null>('zalo_cached_load', { account, thread, limit: 1000 })
    .then((snapshot) => {
      const now = modelStore.get();
      if (
        !snapshot?.messages.length ||
        snapshot.accountId !== account ||
        now.selectedAccount !== account ||
        now.selectedThread !== selectedThread ||
        activeAttempt !== attempt
      )
        return;
      update({ messages: mergeMessages(snapshot.messages, now.messages, selectedThread) });
      hydratePreviews(snapshot.messages);
    })
    .catch(() => {});
}

function hydratePreviews(messages: Message[]) {
  // Text renders first; image previews (IndexedDB) fill in afterwards.
  const run = () => void hydratePreviewsNow(messages);
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 500 });
  else setTimeout(run, 0);
}
async function hydratePreviewsNow(messages: Message[]) {
  const keyFor = (message: Message) => `${message.group ? 'group' : 'user'}:${message.threadId}:${message.id}`;
  const images = messages
    .filter(
      (message) =>
        (message.kind === 'image' || message.text === 'voice.m4a') && !modelStore.get().attachments[keyFor(message)],
    )
    .slice(-100);
  const account = modelStore.get().selectedAccount;
  const found = await loadPreviews(images.flatMap((message) => [account + ':' + keyFor(message), keyFor(message)]));
  if (account !== modelStore.get().selectedAccount) return;
  const added: Record<string, Attachment> = {};
  for (const message of images) {
    const preview = found[account + ':' + keyFor(message)] ?? found[keyFor(message)];
    if (preview && !modelStore.get().attachments[keyFor(message)])
      added[keyFor(message)] = {
        kind: preview.startsWith('data:audio/') ? 'file' : 'image',
        filename: message.text || 'Ảnh Zalo',
        size: null,
        available: false,
        preview,
        previewStatus: 'ready',
      };
  }
  if (Object.keys(added).length) update({ attachments: { ...added, ...modelStore.get().attachments } });
}
async function autoRestore() {
  if (!hasNativeBridge()) return;
  await init();
  if (initialCache) await initialCache;
  if (autoRestoreStarted || !['Chưa kết nối', 'Kết nối thất bại', 'Đã ngắt kết nối'].includes(modelStore.get().status))
    return;
  autoRestoreStarted = true;
  const current = connectionQueue.next();
  const attemptId = crypto.randomUUID();
  activeAttempt = attemptId;
  update({ status: 'Đang khôi phục kết nối…', error: null, restoreFailed: false });
  await connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      // A reload can lose React state while the native worker remains alive: restoring replaces the shown account's worker.
      if (!connectionQueue.current(current)) return;
      const started = await invoke<boolean>('zalo_restore', { attemptId, account: modelStore.get().selectedAccount });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', syncPromptAt: null });
      }
    } catch (error) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', syncPromptAt: null, error: errorText(error) });
      }
    }
  });
}
/** `startOpen` shows only the QR dialog and starts the login at once (used from the inbox); `onClosed` fires when that dialog is gone. `inline` renders the same content in a plain block instead of a modal. */
/** Cancels a pending QR sign-in (same path as the Cancel button); a live connection is left alone. */
export function cancelZaloConnect() {
  if (modelStore.get().status === 'Đã kết nối · thử nghiệm') return;
  activeAttempt = null;
  update({ syncPromptAt: null });
  const current = connectionQueue.next();
  void connectionQueue.enqueue(async () => {
    try {
      await invoke('zalo_stop', { qrOnly: true });
      if (connectionQueue.current(current))
        update({
          status: 'Đã ngắt kết nối',
          qr: null,
          deadline: null,
          accountName: null,
          accountStatusText: null,
          accountAvatar: null,
        });
    } catch (error) {
      if (connectionQueue.current(current)) update({ error: errorText(error) });
    }
  });
}

async function syncFromPhone(account: string) {
  const current = modelStore.get();
  const attempt = activeAttempt;
  if (
    current.selectedAccount !== account ||
    current.status !== 'Đã kết nối · thử nghiệm' ||
    current.phoneSync?.state === 'preparing' ||
    current.phoneSync?.state === 'waiting' ||
    current.phoneSync?.state === 'loading'
  )
    return;
  update({ phoneSync: { state: 'preparing', count: 0 } });
  try {
    await invoke('zalo_phone_sync', { account });
  } catch {
    if (activeAttempt === attempt && modelStore.get().selectedAccount === account)
      update({ phoneSync: { state: 'error', count: 0 } });
  }
}
function groupSyncPending(current: Model) {
  if (current.groupSync !== 'loading') return false;
  if (Date.now() - (current.groupSyncStartedAt ?? 0) < GROUP_SYNC_STUCK_MS) return true;
  update({ groupSync: 'error', groupSyncStartedAt: null, groupSyncError: GROUP_SYNC_STUCK_MESSAGE });
  return false;
}

async function refreshGroups(account: string | null) {
  const current = modelStore.get();
  if (!account || current.selectedAccount !== account) return;
  if (current.status !== 'Đã kết nối · thử nghiệm') {
    update({
      groupSync: 'error',
      groupSyncNote: null,
      groupSyncError: 'Zalo chưa kết nối, hãy kết nối lại trước khi đồng bộ.',
    });
    return;
  }
  if (groupSyncPending(current)) return;
  prefetchForce = true;
  update({ groupSync: 'loading', groupSyncError: null, groupSyncNote: null, groupSyncStartedAt: Date.now() });
  const attempt = activeAttempt;
  try {
    await invoke('zalo_groups_sync', { account });
  } catch (error) {
    if (activeAttempt !== attempt || modelStore.get().selectedAccount !== account) return;
    update({
      groupSync: 'error',
      groupSyncStartedAt: null,
      groupSyncError: typeof error === 'string' && error ? error : 'Không bắt đầu được đồng bộ nhóm. Hãy thử lại.',
    });
  }
}

function accountSyncState(current: boolean, active: boolean, state: Model) {
  if (!current)
    return {
      groupSync: 'idle' as const,
      cacheStatus: 'none' as const,
      groupSyncError: null,
      groupSyncNote: null,
      groupSyncAt: null,
      prefetch: null,
      sessionWarning: null,
      phoneSync: null,
      messageSync: null,
    };
  return {
    groupSync: state.groupSync,
    groupSyncError: state.groupSyncError,
    groupSyncNote: state.groupSyncNote,
    groupSyncAt: state.groupSyncAt,
    prefetch: state.prefetch,
    cacheStatus: state.cacheStatus,
    sessionWarning: state.sessionWarning,
    phoneSync: active ? (state.phoneSync ?? null) : null,
    messageSync: active ? (state.messageSync ?? null) : null,
  };
}

function disconnectedCache(retain: boolean) {
  if (retain)
    return {
      cacheStatus: 'ready' as const,
      accountName: modelStore.get().accountName,
      accountStatusText: modelStore.get().accountStatusText,
    };
  return { cacheStatus: 'none' as const, accountName: null, accountStatusText: null };
}

function disconnectSelectedAccount(vaultError: string | null, stopError: string | null) {
  activeAttempt = null;
  const unconfirmed = pending.size > 0;
  pending.forEach((item) => item.resolve(false));
  pending.clear();
  update({
    status: stopError ? 'Không xác định trạng thái kết nối' : 'Đã ngắt kết nối',
    qr: null,
    messages: [],
    groups: [],
    history: {},
    groupSync: 'idle',
    directVerification: {},
    selectedThread: '',
    verifiedGroups: [],
    verifiedDirect: [],
    notice: null,
    sessionWarning: null,
    cleanupWarning: vaultError ? modelStore.get().cleanupWarning : false,
    ...disconnectedCache(!!(vaultError || stopError)),
    sending: false,
    accountAvatar: null,
    threadProfiles: {},
    attachments: {},
    error:
      [
        vaultError && `Chưa xóa được phiên đã lưu: ${vaultError}`,
        stopError && `Chưa xác nhận dừng kết nối: ${stopError}`,
        unconfirmed && 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.',
      ]
        .filter(Boolean)
        .join(' ') || null,
  });
}

export function ZaloConnect({
  startOpen = false,
  inline = false,
  onClosed,
}: { startOpen?: boolean; inline?: boolean; onClosed?: () => void } = {}) {
  const state = useZalo();
  const [open, setOpen] = useState(startOpen);
  const [signedOut, setSignedOut] = useState(new Set<string>());
  const [now, setNow] = useState(() => Date.now());
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const queue = useRef(connectionQueue);
  const desktop = hasNativeBridge();
  const active = state.status === 'Đã kết nối · thử nghiệm';
  const loading =
    state.status === 'Đang tạo mã QR…' ||
    state.status === 'Đã quét, chờ xác nhận' ||
    state.status === 'Đang khôi phục kết nối…';
  useEffect(() => {
    startZaloReadOnlySync();
  }, []);
  useEffect(() => {
    if (!startOpen && hasNativeBridge() && !loading) void loadAccounts();
  }, [startOpen, loading, state.status]);
  useEffect(() => {
    if (open && !active && !inline && !dialog.current?.open) dialog.current?.showModal();
  }, [open, active, inline]);
  useEffect(() => {
    if (inline && open) heading.current?.focus();
  }, [inline, open]);
  useEffect(() => {
    if (active && open && modelStore.get().status === state.status) {
      dialog.current?.close();
      setOpen(false);
    }
  }, [active, open]);
  useEffect(() => {
    if (!open || state.deadline === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [open, state.deadline]);
  const seconds = remainingSeconds(state.deadline, now);
  const countdown = formatCountdown(seconds);
  function enqueue(action: () => Promise<void>) {
    void queue.current.enqueue(action);
  }
  function connect() {
    if (!desktop) return;
    const current = queue.current.next();
    const attemptId = crypto.randomUUID();
    activeAttempt = attemptId;
    update({
      syncPromptAt: Date.now(),
      status: 'Đang tạo mã QR…',
      messageSync: null,
      phoneSync: null,
      restoreFailed: false,
      qr: null,
      error: null,
      deadline: null,
      accountName: null,
      accountStatusText: null,
      accountAvatar: null,
      threadProfiles: {},
      attachments: {},
      messages: [],
      groups: [],
      groupSync: 'idle',
      history: {},
      directVerification: {},
      selectedThread: '',
      verifiedGroups: [],
      verifiedDirect: [],
      notice: null,
      sessionWarning: null,
      cacheStatus: 'loading',
    });
    enqueue(async () => {
      try {
        await init();
        if (!queue.current.current(current)) return;
        await invoke('zalo_stop', { qrOnly: true });
        if (!queue.current.current(current)) return;
        await invoke('zalo_start', { attemptId });
      } catch (error) {
        if (queue.current.current(current))
          update({ status: 'Kết nối thất bại', syncPromptAt: null, error: errorText(error) });
      }
    });
  }
  const restoreOrScan = useRestoreOrScan(state, openDialog);
  function openDialog() {
    if (!desktop) return;
    setOpen(true);
    connect();
  }
  const started = useRef(false);
  useEffect(() => {
    if (startOpen && !started.current) {
      started.current = true;
      if (desktop) connect();
      else setOpen(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (startOpen && !open) onClosed?.();
  }, [startOpen, open]); // eslint-disable-line react-hooks/exhaustive-deps
  function closeDialog() {
    setOpen(false);
    dialog.current?.close();
    cancelZaloConnect();
  }
  function disconnect(account?: string) {
    const current = queue.current.next();
    return queue.current.enqueue(async () => {
      let running = active && (!account || account === state.selectedAccount);
      const result = await forgetThenStop(
        async () => {
          running = await invoke<boolean>('zalo_forget_session', account ? { account } : {});
          if (account) setSignedOut((prev) => new Set(prev).add(account));
        },
        async () => {
          if (running) await invoke('zalo_stop', { account: account ?? state.selectedAccount ?? null });
        },
      );
      // Đăng xuất một tài khoản đang chạy nền: màn hình của tài khoản đang hiện giữ nguyên.
      if (!running || (account && account !== modelStore.get().selectedAccount)) {
        if (result.vaultError) throw result.vaultError;
        return;
      }
      const vaultError = result.vaultError ? errorText(result.vaultError) : null;
      const stopError = result.stopError ? errorText(result.stopError) : null;
      if (!queue.current.current(current)) return;
      disconnectSelectedAccount(vaultError, stopError);
    });
  }
  async function cleanupSessions() {
    try {
      await invoke('zalo_cleanup_sessions');
      update({ cleanupWarning: false });
    } catch (error) {
      update({ error: errorText(error) });
    }
  }
  function renderScanInstructions() {
    return (
      <>
        {!state.error && (state.qr || state.status === 'Đã quét, chờ xác nhận') && (
          <p className="text-base leading-[1.6] text-[#475467] dark:text-[#98a2b3]">
            {state.qr ? 'Quét mã QR bằng ứng dụng Zalo trên điện thoại.' : 'Xác nhận đăng nhập trên ứng dụng Zalo.'}
          </p>
        )}
        {state.qr && !state.error ? (
          <img
            className="mx-auto my-[18px] aspect-square w-52 max-w-full shrink-0 rounded-lg border border-[#e4e7ec] bg-white object-contain"
            src={state.qr}
            alt="Mã QR đăng nhập Zalo"
          />
        ) : loading ? (
          <div className={qrPlaceholder} role="status">
            <span
              className="size-7 animate-[zalo-spin_1s_linear_infinite] rounded-full border-3 border-[#dbeafe] border-t-[#0068ff] motion-reduce:animate-none"
              aria-hidden="true"
            />
            {state.status}
          </div>
        ) : (
          <div className={qrPlaceholder} role="status">
            {state.status}
          </div>
        )}
      </>
    );
  }
  const content = (
    <>
      <button
        type="button"
        className="absolute top-2.5 right-3 size-11 cursor-pointer border-0 bg-transparent text-[28px]! text-[#475467]! dark:text-[#98a2b3]!"
        aria-label="Đóng"
        onClick={closeDialog}
      >
        ×
      </button>
      <h2 id="zalo-dialog-title" ref={heading} tabIndex={-1} className="outline-none">
        {inline ? 'Kết nối Zalo' : 'Kết nối Zalo cá nhân'}
      </h2>
      {renderScanInstructions()}
      {(loading || state.qr || (state.error && state.deadline !== null)) && (
        <p className="mt-2 mb-3.5 text-[15px] leading-[1.6] text-[#475467] [&_strong]:text-[#101828] dark:text-[#98a2b3] dark:[&_strong]:text-[#f2f4f7] [&_strong]:tabular-nums">
          Thời gian chờ:{' '}
          <strong aria-label={`Còn ${Math.floor(seconds / 60)} phút ${seconds % 60} giây`}>{countdown}</strong>
        </p>
      )}
      {state.error && (
        <p
          className="rounded-lg bg-[#fef3f2] p-2.5 dark:bg-[#3b1d1a] dark:text-[#fda29b] text-left text-base leading-[1.6] text-[#b42318]"
          role="alert"
        >
          {state.error}
        </p>
      )}
      <div className={ui.dialogActions + ' mt-5 justify-center!'}>
        <button type="button" className={`${ui.btnSecondary} ${qrButton} min-w-32`} onClick={closeDialog}>
          {inline ? 'Hủy' : 'Đóng'}
        </button>
        {!loading && !state.qr && !active && (
          <button type="button" className={`${ui.btnPrimary} ${qrButton} min-w-32`} onClick={connect}>
            Thử lại
          </button>
        )}
      </div>
    </>
  );
  function renderZaloAccounts() {
    function renderEmptyAccountAndError() {
      return (
        <>
          {!state.accounts.length && (
            <div className={ui.connectEmpty}>
              <h2>{state.accountName || 'Zalo cá nhân'}</h2>
              <p>{state.status}</p>
              {!desktop && <p id="zalo-desktop-required">Mở ứng dụng desktop để kết nối Zalo.</p>}
              {active && <LogoutButton logout={() => disconnect()} />}
            </div>
          )}
          {desktop && state.error && !open && (
            <p className={ui.settingsError} role="alert">
              {state.error}
            </p>
          )}
        </>
      );
    }

    function renderConnectionDialog() {
      return (
        open &&
        (inline ? (
          <section
            className="relative m-auto flex w-[min(460px,calc(100%-32px))] min-w-0 shrink-0 flex-col rounded-2xl border border-[#e4e7ec] bg-white p-6 text-center shadow-sm dark:border-[#344054] dark:bg-[#1d2939] [&_h2]:mx-8! [&_h2]:mt-1! [&_h2]:mb-3! [&_h2]:text-[22px]! [&_h2]:leading-[1.35]"
            role="region"
            aria-label="Kết nối Zalo bằng mã QR"
            aria-live="polite"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeDialog();
              }
            }}
          >
            {content}
          </section>
        ) : (
          <dialog
            ref={dialog}
            className={
              ui.dialog +
              ' relative w-[min(460px,calc(100%-32px))]! text-center [&_h2]:mx-8! [&_h2]:mt-1! [&_h2]:mb-3! [&_h2]:text-[22px]! [&_h2]:leading-[1.35]'
            }
            aria-labelledby="zalo-dialog-title"
            onCancel={(event) => {
              event.preventDefault();
              closeDialog();
            }}
          >
            {content}
          </dialog>
        ))
      );
    }

    return (
      <div {...(inline && { className: 'contents' })}>
        {!startOpen && (
          <>
            <div className={ui.connectToolbar}>
              <strong>Tài khoản Zalo</strong>
              <button
                type="button"
                className={ui.btnPrimary}
                onClick={openDialog}
                disabled={!desktop}
                {...(!desktop && { 'aria-describedby': 'zalo-desktop-required' })}
              >
                Thêm tài khoản
              </button>
            </div>
            {state.accounts.map((account) => {
              const current = account.id === state.selectedAccount;
              const image = state.accountAvatars[account.id] || (current && active ? state.accountAvatar : null);
              const name = account.name || (current && state.accountName) || 'Zalo …' + account.id.slice(-4);
              const syncState = accountSyncState(current, active, state);
              function renderZaloAccountIdentity() {
                return (
                  <div className={ui.accountInfo}>
                    <strong>{name}</strong>
                    <span>
                      <i className={(current && active) || account.connected ? ui.dotOn : ui.dotOff} />
                      {(current && active) || account.connected
                        ? 'Đã kết nối'
                        : current && loading
                          ? state.status
                          : signedOut.has(account.id)
                            ? 'Đã đăng xuất'
                            : 'Đã lưu trên máy'}
                    </span>
                  </div>
                );
              }

              function renderZaloAccountActions() {
                return (
                  <div className={ui.accountActions}>
                    <AccountChatSettings account={'zalo:' + account.id} name={name}>
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--line) py-3">
                        <span>Đồng bộ tin nhắn</span>
                        <ZaloSyncStatus
                          name={name}
                          selected={current}
                          connected={current && active}
                          {...syncState}
                          onSyncFromPhone={() => syncFromPhone(account.id)}
                          onRefreshGroups={() => refreshGroups(account.id)}
                        />
                      </div>
                      {/* Chưa kết nối thì hàng ngoài chỉ có "Kết nối"; vẫn cho đăng xuất phiên đã lưu ở đây. */}
                      {!((current && active) || account.connected) && !signedOut.has(account.id) && (
                        <div className="flex justify-end border-t border-(--line) py-3">
                          <LogoutButton disabled={loading || !desktop} logout={() => disconnect(account.id)} />
                        </div>
                      )}
                    </AccountChatSettings>
                    {(current && active) || account.connected ? (
                      <LogoutButton disabled={loading || !desktop} logout={() => disconnect(account.id)} />
                    ) : (
                      <button
                        type="button"
                        className={ui.btnSecondary}
                        disabled={loading || !desktop}
                        onClick={() => (signedOut.has(account.id) ? openDialog() : restoreOrScan(account.id))}
                      >
                        {signedOut.has(account.id) ? 'Đăng nhập' : 'Đăng nhập lại'}
                      </button>
                    )}
                  </div>
                );
              }

              return (
                <article key={account.id} className={ui.accountCard + ' flex-wrap'}>
                  <span className={ui.accountAvatar}>{image ? <img src={image} alt="" /> : name.slice(0, 1)}</span>
                  {renderZaloAccountIdentity()}
                  {renderZaloAccountActions()}
                </article>
              );
            })}
            {renderEmptyAccountAndError()}
            {desktop && state.error && !open && (state.selectedAccount || state.error === SESSION_EXPIRED_ERROR) && (
              <button
                type="button"
                className={ui.btnSecondary}
                disabled={loading}
                onClick={() =>
                  state.selectedAccount && state.error !== SESSION_EXPIRED_ERROR
                    ? restoreOrScan(state.selectedAccount)
                    : openDialog()
                }
              >
                {state.selectedAccount && state.error !== SESSION_EXPIRED_ERROR ? 'Kết nối lại' : 'Quét lại mã QR'}
              </button>
            )}
            {state.sessionWarning && (
              <p className={ui.settingsError} role="status">
                {state.sessionWarning}
              </p>
            )}
            {state.cleanupWarning && (
              <div className={ui.settingsError} role="alert">
                Có thể còn phiên cũ trong kho khóa.{' '}
                <button type="button" className={ui.btnSecondary} onClick={() => void cleanupSessions()}>
                  Thử xóa phiên cũ
                </button>
              </div>
            )}
          </>
        )}
        {renderConnectionDialog()}
      </div>
    );
  }

  return renderZaloAccounts();
}
const VIDEO = /\.(mp4|mov|webm|m4v)$/i;
async function fetchAttachment(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
  expectedAccount?: string,
  maximumBytes?: number,
): Promise<{ filename: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (modelStore.get().status !== 'Đã kết nối · thử nghiệm') throw new Error('Zalo chưa kết nối.');
  if (expectedAccount && modelStore.get().selectedAccount !== expectedAccount)
    throw new Error('Tài khoản Zalo đã thay đổi.');
  const result = await invoke<{ filename: string; data: string; size: number }>('zalo_download_attachment', {
    threadId: thread.threadId,
    group: thread.group,
    messageId,
    ...(expectedAccount ? { account: expectedAccount } : {}),
    ...(maximumBytes ? { maxBytes: maximumBytes } : {}),
  });
  if (expectedAccount && modelStore.get().selectedAccount !== expectedAccount)
    throw new Error('Tài khoản Zalo đã thay đổi.');
  return decodeAttachment(result, maximumBytes);
}

function decodeAttachment(result: { filename: string; data: string; size: number }, maximumBytes?: number) {
  if (typeof result.data !== 'string' || typeof result.filename !== 'string')
    throw new Error('Tệp trả về không hợp lệ.');
  const limit = Math.min(VIDEO.test(result.filename) ? 64 * 1024 * 1024 : 8 * 1024 * 1024, maximumBytes ?? Infinity);
  if (result.data.length > Math.ceil(limit / 3) * 4 + 8) throw new Error('Tệp vượt giới hạn dung lượng.');
  const binary = atob(result.data);
  if (binary.length > limit) throw new Error('Tệp vượt giới hạn dung lượng.');
  return {
    filename: result.filename,
    bytes: Uint8Array.from(binary, (character) => character.charCodeAt(0)) as Uint8Array<ArrayBuffer>,
  };
}
/** Explicit preview of a TXT attachment, scoped to the account that owns the conversation. */
export async function loadZaloText(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
  account: string,
): Promise<string> {
  if (!/^\d{1,128}$/.test(account)) throw new Error('Chưa xác định tài khoản Zalo.');
  const { filename, bytes } = await fetchAttachment(thread, messageId, account, MAX_TEXT_PREVIEW_BYTES);
  if (!/\.txt$/i.test(filename)) throw new Error('Tệp không phải TXT.');
  return decodeTextPreview(bytes);
}
export async function downloadZaloAttachment(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
  expectedAccount?: string,
): Promise<void> {
  const { filename, bytes } = await fetchAttachment(thread, messageId, expectedAccount);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Tin thoại của Zalo thường là AAC thô (khung ADTS, bắt đầu 0xFFF) dù tên là .m4a; nhận ra bằng vài byte đầu để trình phát chọn đúng bộ giải mã.
function audioType(bytes: Uint8Array): string {
  if (bytes.length > 2 && bytes[0] === 0xff && (bytes[1]! & 0xf0) === 0xf0) return 'audio/aac';
  if (bytes.length > 4 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'audio/mpeg';
  return 'audio/mp4';
}
// Videos play inline from a temporary object URL; the caller revokes it.
export async function loadZaloVideo(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
  expectedAccount?: string,
): Promise<string> {
  const { filename, bytes } = await fetchAttachment(thread, messageId, expectedAccount);
  return URL.createObjectURL(
    new Blob([bytes], {
      type: /\.webm$/i.test(filename)
        ? 'video/webm'
        : /\.mov$/i.test(filename)
          ? 'video/quicktime'
          : /\.(m4a|aac)$/i.test(filename)
            ? audioType(bytes)
            : 'video/mp4',
    }),
  );
}

// Module-level so mini chat windows can send without the inbox being mounted.
/** Lý do việc tự động chưa gửi được; không có thì gửi. */
function sendRefusal(expectedAccount?: string): string | null {
  const { selectedAccount, status, sending } = modelStore.get();
  if (!expectedAccount || selectedAccount !== expectedAccount)
    return 'Tài khoản Zalo của việc này không phải tài khoản đang chọn.';
  if (status !== 'Đã kết nối · thử nghiệm') return 'Zalo chưa kết nối.';
  return sending ? 'Zalo đang gửi tin khác.' : null;
}

/** Tin do việc tự động gửi thì báo rõ lý do khi không được, để xem ở mục Công việc. */
export async function sendZaloText(
  thread: Pick<Message, 'threadId' | 'group'>,
  text: string,
  quoteId?: string | null,
  replyTo?: { sender: string; text: string } | null,
  automated = false,
  expectedAccount?: string,
): Promise<boolean> {
  if (!automated) return deliverZaloText(thread, text, quoteId, replyTo, false, expectedAccount);
  // Mở lại app thì quyền phía gửi có thể chưa được nạp: nạp lại ngay trước khi gửi.
  await syncZaloReadOnly(true).catch(() => {});
  const refusal = sendRefusal(expectedAccount);
  // “NotSent”: chắc chắn tin chưa đi, nên việc hẹn giờ được tự thử lại.
  if (refusal) throw Object.assign(new Error(refusal), { name: 'NotSent' });
  if (await deliverZaloText(thread, text, quoteId, replyTo, true, expectedAccount)) return true;
  throw new Error(modelStore.get().error ?? 'Kênh không xác nhận đã gửi. App không tự gửi lại.');
}

async function deliverZaloText(
  thread: Pick<Message, 'threadId' | 'group'>,
  text: string,
  quoteId?: string | null,
  replyTo?: { sender: string; text: string } | null,
  automated = false,
  expectedAccount?: string,
): Promise<boolean> {
  touchUserActivity();
  const account = modelStore.get().selectedAccount;
  if ((automated && !expectedAccount) || (expectedAccount && account !== expectedAccount)) return false;
  if (!account || !text.trim() || modelStore.get().sending || modelStore.get().status !== 'Đã kết nối · thử nghiệm')
    return false;
  const requestId = crypto.randomUUID();
  const message: Message = {
    threadId: thread.threadId,
    group: thread.group,
    id: requestId,
    sender: 'Bạn',
    text,
    timestamp: String(Date.now()),
    self: true,
    ...(quoteId && replyTo ? { replyTo } : {}),
  };
  update({ sending: true });
  return new Promise<boolean>((resolve) => {
    pending.set(requestId, { message, resolve });
    void invoke('zalo_send', {
      threadId: thread.threadId,
      group: thread.group,
      text,
      requestId,
      quoteId: quoteId ?? null,
      account,
      automated,
    }).catch((event: Error | string) => {
      pending.delete(requestId);
      update({ error: errorText(event), sending: false });
      resolve(false);
    });
  });
}
const stickerWaits = new Map<string, ((items: Sticker[]) => void)[]>();

/** Phần chợ không cần tài khoản hay hội thoại. */
export const zaloStickerShop: Pick<StickerApi, 'store' | 'pack'> = {
  store: () => invoke<StickerSection[]>('zalo_sticker_store'),
  pack: (link) => invoke<StickerPack>('zalo_sticker_pack', { link }),
};

/** Sticker của Zalo cho một hội thoại: kho theo link, gợi ý theo từ, gửi bằng sticker gốc. */
export function zaloStickers(
  thread: Pick<Message, 'threadId' | 'group'>,
  expectedAccount = modelStore.get().selectedAccount,
): StickerApi {
  return {
    ...zaloStickerShop,
    suggest: (keyword) =>
      new Promise<Sticker[]>((resolve, reject) => {
        stickerWaits.set(keyword, [...(stickerWaits.get(keyword) ?? []), resolve]);
        void invoke('zalo_sticker_suggest', { account: expectedAccount, keyword }).catch(reject);
      }),
    send: (sticker) => sendSticker(thread, sticker, expectedAccount),
  };
}

function sendSticker(thread: Pick<Message, 'threadId' | 'group'>, sticker: Sticker, account: string | null) {
  if (!account || modelStore.get().sending || modelStore.get().status !== 'Đã kết nối · thử nghiệm') return;
  const requestId = crypto.randomUUID();
  const message: Message = {
    threadId: thread.threadId,
    group: thread.group,
    id: requestId,
    sender: 'Bạn',
    text: '[Nhãn dán]',
    timestamp: String(Date.now()),
    self: true,
    kind: 'image',
  };
  update({ sending: true });
  pending.set(requestId, { message, resolve: () => {}, preview: sticker.preview });
  void invoke('zalo_send_sticker', {
    account,
    threadId: thread.threadId,
    group: thread.group,
    stickerId: sticker.id,
    requestId,
  }).catch((event: Error | string) => {
    pending.delete(requestId);
    update({ error: errorText(event), sending: false });
  });
}
function filePreviewUrl(filename: string, data: string) {
  if (filename === 'voice.m4a') return 'data:audio/mp4;base64,' + data;
  const extension = /\.(png|gif|jpe?g)$/i.exec(filename)?.[1]?.toLowerCase();
  if (!extension) return null;
  const mime = extension === 'jpg' ? 'jpeg' : extension;
  return `data:image/${mime};base64,${data}`;
}

function sentTextPreview(file: File, data: string) {
  if (/\.txt$/i.test(file.name)) {
    try {
      return textPreviewFromBytes(Uint8Array.from(atob(data), (character) => character.charCodeAt(0)));
    } catch {
      /* Invalid text remains a normal file. */
    }
  }
  return null;
}

export async function sendZaloFile(
  thread: Pick<Message, 'threadId' | 'group'>,
  file: File,
  width?: number,
  height?: number,
  expectedAccount?: string,
  /** Ảnh gửi kèm trong cùng một lần để Zalo gộp thành cụm. */
  more: { file: File; width?: number; height?: number }[] = [],
): Promise<boolean> {
  touchUserActivity();
  if (more.some((item) => !validChatFile(item.file))) return false;
  if (expectedAccount && modelStore.get().selectedAccount !== expectedAccount) return false;
  if (modelStore.get().status !== 'Đã kết nối · thử nghiệm' || modelStore.get().sending || !validChatFile(file))
    return false;
  const owner = modelStore.get().selectedAccount;
  const read = (source: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp.'));
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result.split(',')[1] ?? '')
          : reject(new Error('Không đọc được tệp.'));
      reader.readAsDataURL(source);
    });
  let data: string;
  let extra: { filename: string; data: string; width: number | null; height: number | null }[];
  try {
    data = await read(file);
    extra = await Promise.all(
      more.map(async (item) => ({
        filename: item.file.name,
        data: await read(item.file),
        width: item.width ?? null,
        height: item.height ?? null,
      })),
    );
  } catch {
    update({ error: 'Không đọc được tệp đã chọn.' });
    return false;
  }
  if (
    !owner ||
    owner !== modelStore.get().selectedAccount ||
    modelStore.get().status !== 'Đã kết nối · thử nghiệm' ||
    modelStore.get().sending
  )
    return false;
  const textPreview = sentTextPreview(file, data);
  const requestId = crypto.randomUUID();
  const message: Message = {
    threadId: thread.threadId,
    group: thread.group,
    id: requestId,
    sender: 'Bạn',
    text: file.name,
    timestamp: String(Date.now()),
    self: true,
    kind: /\.(png|gif|jpe?g)$/i.test(file.name) ? 'image' : 'file',
  };
  update({ sending: true });
  return new Promise<boolean>((resolve) => {
    pending.set(requestId, {
      message,
      resolve,
      ...(textPreview ? { textPreview, owner, fileSize: file.size } : {}),
      preview: filePreviewUrl(file.name, data),
      morePreviews: extra.map(
        (item) => `data:image/${/\.png$/i.test(item.filename) ? 'png' : 'jpeg'};base64,` + item.data,
      ),
    });
    void invoke('zalo_send_file', {
      ...(extra.length ? { more: extra } : {}),
      threadId: thread.threadId,
      group: thread.group,
      filename: file.name,
      data,
      width: width ?? null,
      height: height ?? null,
      requestId,
    }).catch((event: Error | string) => {
      pending.delete(requestId);
      update({ error: errorText(event), sending: false });
      resolve(false);
    });
  });
}

export async function verifyDirect(threadId: string) {
  if (
    modelStore.get().status !== 'Đã kết nối · thử nghiệm' ||
    modelStore.get().verifiedDirect.includes(threadId) ||
    modelStore.get().directVerification[threadId] === 'loading'
  )
    return;
  const attempt = activeAttempt;
  update({ directVerification: { ...modelStore.get().directVerification, [threadId]: 'loading' } });
  try {
    const alreadyVerified = await invoke<boolean>('zalo_verify_direct', { threadId });
    if (alreadyVerified && activeAttempt === attempt && modelStore.get().status === 'Đã kết nối · thử nghiệm') {
      const directVerification = { ...modelStore.get().directVerification };
      delete directVerification[threadId];
      update({
        verifiedDirect: Array.from(new Set([...modelStore.get().verifiedDirect, threadId])),
        directVerification,
      });
    }
  } catch {
    if (
      activeAttempt === attempt &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      !modelStore.get().verifiedDirect.includes(threadId)
    )
      update({ directVerification: { ...modelStore.get().directVerification, [threadId]: 'DIRECT_LOCAL' } });
  }
}

export function useZaloThread(thread: Pick<Message, 'threadId' | 'group'> & { accountId?: string }) {
  const zalo = useZalo();
  const scoped = isZaloPopupAccountActive(thread.accountId, zalo.selectedAccount);
  return {
    threadProfiles: scoped ? zalo.threadProfiles : {},
    verifiedDirect: scoped ? zalo.verifiedDirect : [],
    selectedAccount: zalo.selectedAccount,
    messages: scoped
      ? zalo.messages.filter((message) => message.threadId === thread.threadId && message.group === thread.group)
      : [],
    attachments: scoped ? zalo.attachments : {},
    connected: scoped && zalo.status === 'Đã kết nối · thử nghiệm',
    sending: zalo.sending,
    error: zalo.error,
  };
}

export function ZaloInbox({ visible = true }: { onOpenSettings: () => void; visible?: boolean }) {
  const state = useZalo();
  const [addingAccount, setAddingAccount] = useState(false);
  // Bumped only when the connect card opens, so closing it keeps the selected conversation mounted.
  const [connectNonce, setConnectNonce] = useState(0);
  const openConnect = () => {
    setConnectNonce((n) => n + 1);
    setAddingAccount(true);
  };
  const dismissConnect = () => {
    if (!addingAccount) return;
    cancelZaloConnect();
    setAddingAccount(false);
  };
  const [syncPromptOpen, setSyncPromptOpen] = useState(false);
  const syncPrompt = useRef<HTMLDialogElement>(null);
  const syncConfirmBtn = useRef<HTMLButtonElement>(null);
  const connected = state.status === 'Đã kết nối · thử nghiệm';
  // A sync that never reports back must not keep the button disabled forever.
  useEffect(() => {
    if (state.groupSync !== 'loading') return;
    const wait = Math.max(0, GROUP_SYNC_STUCK_MS - (Date.now() - (state.groupSyncStartedAt ?? Date.now())));
    const timer = setTimeout(
      () => update({ groupSync: 'error', groupSyncStartedAt: null, groupSyncError: GROUP_SYNC_STUCK_MESSAGE }),
      wait,
    );
    return () => clearTimeout(timer);
  }, [state.groupSync, state.groupSyncStartedAt]);
  // Ask once after a user-initiated connect (valid for 5 minutes); waits until the inbox is visible.
  useEffect(() => {
    if (!visible || !connected || state.syncPromptAt === null) return;
    const fresh = Date.now() - state.syncPromptAt <= SYNC_PROMPT_WINDOW_MS;
    update({ syncPromptAt: null });
    if (fresh) setSyncPromptOpen(true);
  }, [visible, connected, state.syncPromptAt]);
  useEffect(() => {
    if (syncPromptOpen && visible && !syncPrompt.current?.open) {
      syncPrompt.current?.showModal();
      syncConfirmBtn.current?.focus();
    }
  }, [syncPromptOpen, visible]);
  // Loads the local cache, then reconnects the saved account once per session so new messages arrive without a click.
  // Only development builds can restore a session (they keep it in a local file); packaged builds never touch the OS keychain here.
  useEffect(() => {
    if (!hasNativeBridge()) return;
    void init()
      .then(() => initialCache)
      .then(() => {
        if (modelStore.get().accounts.length > 0) return autoRestore();
      })
      .catch(() => {});
  }, []);
  const restoreOrScan = useRestoreOrScan(state, openConnect);
  function reconnect(account = modelStore.get().selectedAccount) {
    if (account) return restoreOrScan(account);
    if (state.restoreFailed) return openConnect();
    autoRestoreStarted = false;
    update({ syncPromptAt: Date.now() });
    void autoRestore()
      .catch(() => {})
      .then(() => {
        if (
          modelStore.get().status !== 'Đã kết nối · thử nghiệm' &&
          modelStore.get().status !== 'Đang khôi phục kết nối…'
        )
          openConnect();
      });
  }
  const send = sendZaloText;
  const sendFile = sendZaloFile;
  function closeSyncPrompt() {
    syncPrompt.current?.close();
    setSyncPromptOpen(false);
  }
  // Fills previews for groups that have no messages yet: first PREFETCH_MAX groups in the list order, one at a time.
  // Groups carry no activity timestamp, so the list order is the only signal; groups with messages are skipped.
  useEffect(() => {
    if (!connected) {
      prefetchedAccounts.clear();
      prefetchForce = false;
      return;
    }
    const account = state.selectedAccount;
    if (!account || !state.groupSyncAt || (state.groupSync !== 'partial' && state.groupSync !== 'ready')) return;
    if (!prefetchForce && prefetchedAccounts.has(account)) return;
    if (prefetchRunning) return;
    prefetchForce = false;
    prefetchedAccounts.add(account);
    void prefetchGroupHistory(account, loadHistory);
  }, [connected, state.selectedAccount, state.groupSync, state.groupSyncAt]);
  async function loadHistory(threadId: string) {
    if (
      modelStore.get().status !== 'Đã kết nối · thử nghiệm' ||
      modelStore.get().history[threadId] === 'loading' ||
      modelStore.get().history[threadId] === 'done' ||
      modelStore.get().history[threadId] === 'partial' ||
      !modelStore.get().verifiedGroups.includes(threadId)
    )
      return;
    update({ history: { ...modelStore.get().history, [threadId]: 'loading' } });
    try {
      await invoke('zalo_group_history', { threadId, account: modelStore.get().selectedAccount });
    } catch {
      update({ history: { ...modelStore.get().history, [threadId]: 'error' } });
    }
  }
  return (
    <>
      <ConversationZaloPersonalView
        friendNames={state.friendNames}
        visible={visible}
        key={addingAccount ? `qr:${connectNonce}` : activeAttempt || 'offline'}
        onDismissConnect={dismissConnect}
        connectPanel={
          visible && addingAccount ? <ZaloConnect startOpen inline onClosed={() => setAddingAccount(false)} /> : null
        }
        onOpenSettings={() => reconnect()}
        onAddAccount={() => openConnect()}
        accounts={state.accounts}
        selectedAccount={state.selectedAccount}
        onSwitchAccount={(id) => {
          if (state.accounts.some((item) => item.id === id && !item.connected)) reconnect(id);
          else void switchAccount(id);
        }}
        otherAccounts={state.otherAccounts}
        friends={state.friends}
        accountAvatars={state.accountAvatars}
        onLoadAllAccounts={() => loadOtherAccounts()}
        otherThreads={state.otherThreads}
        onOpenOtherThread={openOtherThread}
        accountName={state.accountName}
        accountAvatar={state.accountAvatar}
        threadProfiles={state.threadProfiles}
        attachments={state.attachments}
        onDownloadAttachment={downloadZaloAttachment}
        onLoadTextAttachment={loadZaloText}
        onLoadVideo={loadZaloVideo}
        cacheStatus={state.cacheStatus}
        verifiedGroups={state.verifiedGroups}
        verifiedDirect={state.verifiedDirect}
        directVerification={state.directVerification}
        onVerifyDirect={verifyDirect}
        groups={state.groups}
        history={state.history}
        onSelectThread={(thread) => {
          update({ selectedThread: `${thread.group ? 'group' : 'user'}:${thread.threadId}` });
          loadSelectedHistory();
          if (!thread.group) void verifyDirect(thread.threadId);
        }}
        onLoadHistory={loadHistory}
        status={state.status}
        messages={state.messages}
        notice={state.notice}
        error={hasNativeBridge() ? state.error : null}
        sending={state.sending}
        onSend={send}
        onSendFile={sendFile}
        stickersFor={zaloStickers}
      />
      {visible && syncPromptOpen && (
        <dialog
          ref={syncPrompt}
          className={ui.dialog}
          aria-labelledby="zalo-sync-title"
          aria-describedby="zalo-sync-info"
          onCancel={(event) => {
            event.preventDefault();
            closeSyncPrompt();
          }}
        >
          <h2 className="mb-2 text-[17px]! font-semibold text-(--ink)" id="zalo-sync-title">
            Đồng bộ tin nhắn Zalo?
          </h2>
          <p className="mb-5 text-sm leading-normal text-(--muted)" id="zalo-sync-info">
            Tải tin nhắn gần đây và danh sách nhóm từ Zalo. Chỉ đọc, không gửi gì tới Zalo.
          </p>
          {state.groupSync === 'loading' && (
            <p className="mb-3 text-xs text-(--muted)" role="status">
              Đang đồng bộ nhóm…
            </p>
          )}
          <footer className="mt-1 flex justify-end gap-2 max-[420px]:flex-col-reverse">
            <button
              type="button"
              className={`${syncPromptBtn} border-(--line) bg-transparent text-(--ink) hover:bg-black/5 dark:hover:bg-white/10`}
              onClick={closeSyncPrompt}
            >
              Để sau
            </button>
            <button
              type="button"
              ref={syncConfirmBtn}
              className={`${syncPromptBtn} bg-(--focus) text-white dark:bg-(--blue-dark)`}
              onClick={() => {
                closeSyncPrompt();
                void refreshGroups(modelStore.get().selectedAccount);
              }}
            >
              Đồng bộ
            </button>
          </footer>
        </dialog>
      )}
    </>
  );
}
