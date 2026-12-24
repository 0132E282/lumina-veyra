import { ui } from '@/components/ui';
import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { validChatFile } from '@/features/inbox/chat-file';
import { toMs } from '@/features/inbox/chat-time';
import { ConversationZaloPersonalView } from '@/features/inbox/ConversationZaloPersonalView';
import { chatMuted } from '@/features/inbox/notification-settings';
import { bubbleForIncoming } from '@/features/inbox/popup-chats';
import { receiveReaction } from '@/features/inbox/reactions';
import { receiveLocalMessage } from '@/features/inbox/thread-preferences';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { acceptsAttempt, statusAfterStop } from '@/features/zalo/attempt.mjs';
import { formatCountdown, remainingSeconds } from '@/features/zalo/countdown.mjs';
import { receiveDelivery } from '@/features/zalo/delivery-status.mjs';
import { DESKTOP_REQUIRED } from '@/features/zalo/desktop-only.mjs';
import { forgetThenStop } from '@/features/zalo/disconnect.mjs';
import { mergeGroupSnapshot } from '@/features/zalo/merge-groups.mjs';
import { mergeMessages } from '@/features/zalo/merge-messages.mjs';
import { loadPreviews, savePreview } from '@/features/zalo/preview-store';
import { createSessionQueue } from '@/features/zalo/session-queue.mjs';
import { hasNativeBridge, invoke, listenToZalo, listenToZaloBackground } from '@/features/zalo/transport';
import type { JsonValue } from '@/shared/json';
import { createStore } from '@/store/createStore';
import { useEffect, useRef, useState } from 'react';

type Message = {
  senderId?: string;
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
};
type ThreadProfile = {
  gender?: 'male' | 'female';
  name?: string;
  image?: string;
  /** Member portraits of a group without a picture, and its member count (a collage like the Zalo app's). */ collage?: string[];
  members?: number;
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
  friendNames: Record<string, string>;
  status: string;
  qr: string | null;
  messages: Message[];
  error: string | null;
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
  history: Record<string, 'loading' | 'partial' | 'error'>;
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
    { name: string | null; groups: { id: string; name: string | null }[]; messages: Message[] }
  >;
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
  history: {},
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
});
const pending = new Map<string, { message: Message; preview?: string; resolve: (sent: boolean) => void }>();
let initialized: Promise<void> | undefined;
let activeAttempt: string | null = null;
const connectionQueue = createSessionQueue();
let initialCache: Promise<void> | null = null;
let autoRestoreStarted = false;
// Hộp QR: khung trạng thái và nút trong hộp thoại.
const qrPlaceholder =
  'mx-auto my-[18px] flex size-52 flex-col items-center justify-center gap-3 rounded-lg border border-[#e4e7ec] p-4 text-base leading-normal text-[#475467]';
const qrButton = 'min-h-11! px-[18px]! py-2.5! text-base!';

function update(patch: Partial<Model>) {
  modelStore.patch(patch);
}
function mergeIncoming(incoming: Message[]) {
  const merged = mergeMessages(modelStore.get().messages, incoming, modelStore.get().selectedThread);
  const before = new Set(
    modelStore
      .get()
      .messages.filter((message) => message.group)
      .map((message) => message.threadId),
  );
  const after = new Set(merged.filter((message) => message.group).map((message) => message.threadId));
  const history = { ...modelStore.get().history };
  for (const id of before) if (!after.has(id) && history[id] === 'partial') delete history[id];
  return { messages: merged, history };
}
const useZalo = () => modelStore.use();
// Tin lấy bù sau khi nối lại kết nối là tin cũ: không báo thông báo hay bong bóng cho chúng.
const FRESH_MESSAGE_MS = 120_000;
let backgroundListening = false;
function initBackground() {
  if (backgroundListening) return;
  backgroundListening = true;
  void listenToZaloBackground<{ account?: string; message?: Message }>(({ account, message }) => {
    if (
      typeof account !== 'string' ||
      !/^\d{1,128}$/.test(account) ||
      !message ||
      typeof message !== 'object' ||
      typeof message.threadId !== 'string' ||
      message.self
    )
      return;
    const key = `${message.group ? 'group' : 'user'}:${message.threadId}`;
    receiveLocalMessage(account + '|' + key, toMs(String(message.timestamp)));
    if (Date.now() - toMs(String(message.timestamp)) < FRESH_MESSAGE_MS && !chatMuted('zalo:' + account, key))
      void invoke('notifications_message', {
        accountId: 'zalo:' + account,
        eventId: message.id,
        sender: message.sender,
        text: message.text,
      }).catch(() => undefined);
    loadOtherAccounts(account);
  });
}
function init() {
  initBackground();
  initialized ??= listenToZalo<ZaloEvent>((event) => {
    if (event.type === 'reattach' && event.attemptId) {
      activeAttempt = event.attemptId;
      update({
        status: event.connected ? 'Đã kết nối · thử nghiệm' : 'Đang tạo mã QR…',
        notice: event.pendingSends
          ? 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.'
          : null,
      });
      return;
    }
    if (event.type === 'reattach_partial') {
      update({ sessionWarning: 'Một phần sự kiện trong phiên đã bị bỏ lỡ; danh sách và lịch sử có thể chưa đầy đủ.' });
      return;
    }
    if (event.type === 'reattach_pending') {
      update({ notice: 'Có yêu cầu gửi chưa rõ kết quả trước khi tải lại trang. Kiểm tra Zalo trước khi gửi lại.' });
      return;
    }
    if (event.type === 'transport_error') {
      update({
        error: 'Mất kết nối hoặc bỏ lỡ sự kiện từ dịch vụ Zalo cục bộ. Hãy tải lại trang và kiểm tra trạng thái.',
      });
      return;
    }
    if (!acceptsAttempt(activeAttempt, event.attemptId)) return;
    // Tài khoản đang hiện đã kết nối: mở nền các tài khoản đã lưu khác để cả hai cùng nhận tin.
    if (event.type === 'connected') void invoke('zalo_restore_background').catch(() => undefined);
    if (event.type === 'reaction' || event.type === 'reaction_error') {
      receiveReaction(modelStore.get().selectedAccount ?? '', { ...event, messageId: event.messageId ?? undefined });
      return;
    }
    if (event.type === 'delivery') {
      if (modelStore.get().selectedAccount && event.threadId)
        receiveDelivery(modelStore.get().selectedAccount!, {
          threadId: event.threadId,
          group: event.group,
          messageIds: event.messageIds,
          state: event.state,
        });
      return;
    }
    if (event.type === 'login') {
      if ((event.kind === 'started' || event.kind === 'restoring') && typeof event.deadline === 'number')
        update({ deadline: event.deadline });
      else if (
        event.kind === 'qr' &&
        event.image?.startsWith('data:image/png;base64,') &&
        event.image.length < 2_000_000
      )
        update({ qr: event.image, status: 'Quét mã QR bằng Zalo', error: null, messages: [] });
      else if (event.kind === 'scanned') update({ status: 'Đã quét, chờ xác nhận', qr: null });
      else if (event.kind === 'expired' || event.kind === 'declined')
        update({ status: 'Mã QR hết hạn hoặc bị từ chối', qr: null });
    } else if (event.type === 'profile' && modelStore.get().status === 'Đã kết nối · thử nghiệm')
      update({
        accountName: typeof event.profile?.name === 'string' ? event.profile.name : modelStore.get().accountName,
        accountStatusText:
          event.profile && 'statusText' in event.profile
            ? (event.profile.statusText ?? '')
            : modelStore.get().accountStatusText,
      });
    else if (
      event.type === 'avatar' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      typeof event.image === 'string' &&
      event.image.length <= 1_398_200 &&
      /^data:image\/(png|jpeg|webp);base64,/.test(event.image)
    ) {
      update({
        accountAvatar: event.image,
        ...(modelStore.get().selectedAccount
          ? { accountAvatars: { ...modelStore.get().accountAvatars, [modelStore.get().selectedAccount!]: event.image } }
          : {}),
      });
      if (modelStore.get().selectedAccount) void savePreview(`avatar:${modelStore.get().selectedAccount}`, event.image);
    } else if (
      (event.type === 'attachment' ||
        event.type === 'attachment_preview' ||
        event.type === 'attachment_preview_error') &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      typeof event.threadId === 'string' &&
      /^\d{1,128}$/.test(event.threadId) &&
      typeof event.group === 'boolean' &&
      typeof event.messageId === 'string' &&
      /^\d{1,128}$/.test(event.messageId)
    ) {
      const key = `${event.group ? 'group' : 'user'}:${event.threadId}:${event.messageId}`;
      const previous = modelStore.get().attachments[key];
      if (
        event.type === 'attachment' &&
        (event.kind === 'file' || event.kind === 'image') &&
        typeof event.filename === 'string' &&
        event.filename.length <= 360 &&
        typeof event.available === 'boolean'
      ) {
        if (previous || Object.keys(modelStore.get().attachments).length < 100)
          update({
            attachments: {
              ...modelStore.get().attachments,
              [key]: {
                kind: event.kind,
                filename: event.filename,
                size:
                  typeof event.size === 'number' && Number.isSafeInteger(event.size) && event.size >= 0
                    ? event.size
                    : null,
                available: event.available,
                preview: previous?.preview,
                previewStatus:
                  event.kind === 'image'
                    ? previous?.preview
                      ? 'ready'
                      : previous?.previewStatus === 'error'
                        ? 'error'
                        : event.available
                          ? 'loading'
                          : 'error'
                    : undefined,
              },
            },
          });
      } else if (
        event.type === 'attachment_preview' &&
        previous &&
        typeof event.image === 'string' &&
        event.image.length <= 1398200 &&
        (previous.kind === 'image'
          ? /^data:image\/(png|gif|jpeg|webp);base64,/.test(event.image)
          : previous.filename === 'voice.m4a' && event.image.startsWith('data:audio/mp4;base64,'))
      ) {
        if (modelStore.get().selectedAccount)
          void savePreview(modelStore.get().selectedAccount + ':' + key, event.image);
        update({
          attachments: {
            ...modelStore.get().attachments,
            [key]: { ...previous, preview: event.image, previewStatus: 'ready' },
          },
        });
      } else if (event.type === 'attachment_preview_error' && previous?.kind === 'image')
        update({ attachments: { ...modelStore.get().attachments, [key]: { ...previous, previewStatus: 'error' } } });
    } else if (
      (event.type === 'thread_profile' || event.type === 'thread_avatar') &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      typeof event.threadId === 'string' &&
      /^\d{1,128}$/.test(event.threadId) &&
      typeof event.group === 'boolean'
    ) {
      const key = `${event.group ? 'group' : 'user'}:${event.threadId}`;
      const verified = event.group
        ? modelStore.get().verifiedGroups.includes(event.threadId)
        : modelStore.get().verifiedDirect.includes(event.threadId);
      const groupMember =
        !event.group &&
        modelStore
          .get()
          .messages.some((message) => message.group && !message.self && message.senderId === event.threadId);
      if (verified || groupMember) {
        const prior = modelStore.get().threadProfiles[key] ?? {};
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
              : undefined;
        update({ threadProfiles: { ...modelStore.get().threadProfiles, [key]: { name, image, gender } } });
      }
    } else if (
      event.type === 'thread_collage' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.group === true &&
      typeof event.threadId === 'string' &&
      /^\d{1,128}$/.test(event.threadId) &&
      Array.isArray(event.images)
    ) {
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
    } else if (
      event.type === 'friend_names' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      Array.isArray(event.names)
    ) {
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
    } else if (
      event.type === 'friends' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      Array.isArray(event.ids)
    )
      update({
        friends: event.ids
          .filter((id): id is string => typeof id === 'string' && /^\d{1,128}$/.test(id))
          .slice(0, 5000),
      });
    else if (event.type === 'connected' && modelStore.get().status !== 'Đã kết nối · thử nghiệm')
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
    else if (
      event.type === 'message' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.message &&
      typeof event.message !== 'string'
    ) {
      const message = event.message;
      // Someone wrote in a conversation that is not on screen: a bubble appears at the corner (unless the Zalo inbox is open).
      if (!message.self && typeof message.threadId === 'string') {
        const key = `${message.group ? 'group' : 'user'}:${message.threadId}`;
        if (modelStore.get().selectedAccount)
          receiveLocalMessage(modelStore.get().selectedAccount + '|' + key, toMs(String(message.timestamp)));
        const name = message.group
          ? modelStore.get().groups.find((group) => group.id === message.threadId)?.name || `Nhóm ${message.threadId}`
          : message.sender || `Hội thoại ${message.threadId}`;
        if (
          Date.now() - toMs(String(message.timestamp)) < FRESH_MESSAGE_MS &&
          !chatMuted('zalo:' + modelStore.get().selectedAccount, key)
        )
          bubbleForIncoming('zalo', {
            key: `zalo:${key}`,
            channel: 'zalo',
            name,
            threadId: message.threadId,
            group: !!message.group,
            ...(modelStore.get().threadProfiles[key]?.image
              ? { avatar: modelStore.get().threadProfiles[key]!.image }
              : {}),
          });
      }
      update({
        ...mergeIncoming([event.message]),
        ...(event.message.group
          ? { verifiedGroups: Array.from(new Set([...modelStore.get().verifiedGroups, event.message.threadId])) }
          : { verifiedDirect: Array.from(new Set([...modelStore.get().verifiedDirect, event.message.threadId])) }),
        notice: null,
      });
    } else if (event.type === 'cache' && modelStore.get().status === 'Đã kết nối · thử nghiệm' && event.cache)
      (update({
        accountName: modelStore.get().accountName ?? event.cache.accountName,
        accountStatusText: modelStore.get().accountStatusText ?? event.cache.statusText ?? null,
        groups: event.cache.groups,
        messages: mergeMessages(modelStore.get().messages, event.cache.messages, modelStore.get().selectedThread),
        cacheStatus: 'ready',
      }),
        void hydratePreviews(event.cache.messages));
    else if (event.type === 'cache_error') update({ cacheStatus: 'error' });
    else if (event.type === 'session_warning')
      update({ sessionWarning: 'Không lưu được phiên vào kho khóa. Lần sau cần quét mã QR.' });
    else if (event.type === 'session_cleanup_warning') update({ cleanupWarning: true });
    else if (event.type === 'session_cleanup_ok') update({ cleanupWarning: false });
    else if (event.type === 'groups_loading' && modelStore.get().status === 'Đã kết nối · thử nghiệm')
      update({ groupSync: 'loading', groupSyncError: null });
    else if (
      event.type === 'groups' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      Array.isArray(event.groups)
    ) {
      const merged = mergeGroupSnapshot(modelStore.get().groups, modelStore.get().verifiedGroups, event.groups);
      update({ ...merged, groupSync: event.complete === false ? 'loading' : event.empty ? 'empty' : 'partial' });
    } else if (event.type === 'groups_error' && modelStore.get().status === 'Đã kết nối · thử nghiệm')
      update({
        groupSync: 'error',
        groupSyncError:
          event.code === 'group_timeout'
            ? 'Zalo phản hồi quá chậm (GROUPS_TIMEOUT). Hãy thử đồng bộ lại.'
            : event.code === 'group_response_invalid'
              ? 'Zalo trả dữ liệu nhóm không đúng định dạng (GROUPS_FORMAT); danh sách cũ được giữ lại.'
              : 'Không tải được nhóm từ Zalo (GROUPS_REQUEST). Kiểm tra kết nối và thử lại.',
      });
    else if (
      event.type === 'direct_verified' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId &&
      /^\d{1,128}$/.test(event.threadId)
    ) {
      const directVerification = { ...modelStore.get().directVerification };
      delete directVerification[event.threadId];
      update({
        verifiedDirect: Array.from(new Set([...modelStore.get().verifiedDirect, event.threadId])),
        directVerification,
      });
    } else if (
      event.type === 'direct_verify_error' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId &&
      !modelStore.get().verifiedDirect.includes(event.threadId)
    )
      update({
        directVerification: {
          ...modelStore.get().directVerification,
          [event.threadId]: event.code || 'DIRECT_REQUEST',
        },
      });
    else if (
      event.type === 'group_history' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId &&
      Array.isArray(event.messages)
    ) {
      const merged = mergeIncoming(event.messages);
      const retained = merged.messages.some((message) => message.group && message.threadId === event.threadId);
      update({
        ...merged,
        history: { ...merged.history, [event.threadId]: event.messages.length && !retained ? 'error' : 'partial' },
      });
    } else if (
      event.type === 'group_history_error' &&
      modelStore.get().status === 'Đã kết nối · thử nghiệm' &&
      event.threadId
    )
      update({ history: { ...modelStore.get().history, [event.threadId]: 'error' } });
    else if (event.type === 'sent' && event.requestId) {
      const message = pending.get(event.requestId);
      pending.delete(event.requestId);
      if (message) {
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
        message.resolve(true);
        const canPlace = !!event.messageId || !!message.message.kind;
        update({
          ...(canPlace ? mergeIncoming([{ ...message.message, id: event.messageId || message.message.id }]) : {}),
          notice: canPlace ? null : 'Đã gửi; tin nhắn có thể xuất hiện khi đồng bộ.',
          error: null,
          sending: false,
        });
      }
    } else if (event.type === 'send_error') {
      if (event.requestId) {
        pending.get(event.requestId)?.resolve(false);
        pending.delete(event.requestId);
      }
      update({
        error:
          (
            {
              SESSION: 'Tài khoản chưa kết nối nên chưa gửi được. Kết nối lại rồi thử lại.',
              VOICE: 'Zalo không nhận đoạn ghi âm này. Hãy ghi lại một đoạn ngắn hơn.',
              QUOTE: 'Không trích dẫn được tin này. Bỏ phần trả lời rồi gửi lại.',
            } as Record<string, string>
          )[event.code ?? ''] ?? 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.',
        sending: false,
      });
    } else if (event.type === 'error')
      update({
        status: 'Kết nối thất bại',
        qr: null,
        accountName: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountName : null,
        accountStatusText: modelStore.get().cacheStatus === 'ready' ? modelStore.get().accountStatusText : null,
        accountAvatar: null,
        threadProfiles: {},
        attachments: {},
        deadline: event.code === 'timeout' ? modelStore.get().deadline : null,
        error: typeof event.message === 'string' ? event.message : 'Lỗi kết nối',
      });
    else if (event.type === 'disconnected' || event.type === 'stopped') {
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
  })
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
          void loadAccounts();
        })
        .catch(() => {
          if (modelStore.get().status === 'Chưa kết nối') update({ cacheStatus: 'error' });
        });
    })
    .catch((error: Error | string) => {
      initialized = undefined;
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
export async function loadAccounts() {
  try {
    const accounts = await invoke<AccountInfo[]>('zalo_accounts');
    if (!Array.isArray(accounts)) return;
    const clean = accounts
      .filter((accountInfo) => typeof accountInfo?.id === 'string' && /^\d{1,128}$/.test(accountInfo.id))
      .slice(0, 100)
      .map((accountInfo) => ({
        id: accountInfo.id,
        name: typeof accountInfo.name === 'string' ? accountInfo.name : null,
        connected: accountInfo.connected === true,
      }));
    // Nhiều tài khoản chạy cùng lúc (một ở phía trước, còn lại chạy nền): tài khoản đang hiện là tài khoản đã chọn, không phải tài khoản chạy đầu tiên.
    const running = clean.filter((item) => item.connected);
    const connected =
      running.find((item) => item.id === modelStore.get().selectedAccount) ??
      (running.length === 1 ? running[0] : undefined);
    const saved = await loadPreviews(clean.map((item) => `avatar:${item.id}`));
    const avatars = { ...modelStore.get().accountAvatars };
    for (const item of clean) {
      const image = saved[`avatar:${item.id}`];
      if (image) avatars[item.id] = image;
    }
    if (connected && modelStore.get().accountAvatar) {
      avatars[connected.id] = modelStore.get().accountAvatar!;
      void savePreview(`avatar:${connected.id}`, modelStore.get().accountAvatar!);
    }
    update({ accounts: clean, accountAvatars: avatars, ...(connected ? { selectedAccount: connected.id } : {}) });
  } catch {
    /* The list is a convenience; keep the previous one. */
  }
}
// Cached snapshots of the other accounts, for the read-only "all accounts" view.
// Bộ nhớ đệm trong RAM: mỗi tài khoản chỉ đọc lại từ SQLite khi hết hạn (TTL) hoặc khi có tin mới của chính nó; tin nền dồn lại trong 1,5 giây.
const OTHERS_TTL_MS = 60_000;
const OTHERS_DEBOUNCE_MS = 1_500;
const otherLoadedAt = new Map<string, number>();
const otherStale = new Set<string>();
let loadingOthers = false;
let othersTimer: ReturnType<typeof setTimeout> | undefined;
function loadOtherAccounts(changed?: string) {
  if (!hasNativeBridge()) return;
  if (changed) otherStale.add(changed);
  if (othersTimer) return;
  othersTimer = setTimeout(
    () => {
      othersTimer = undefined;
      void refreshOtherAccounts();
    },
    changed ? OTHERS_DEBOUNCE_MS : 0,
  );
}
async function refreshOtherAccounts() {
  if (loadingOthers) {
    othersTimer ??= setTimeout(() => {
      othersTimer = undefined;
      void refreshOtherAccounts();
    }, OTHERS_DEBOUNCE_MS);
    return;
  }
  const ids = modelStore
    .get()
    .accounts.map((accountInfo) => accountInfo.id)
    .filter((id) => id !== modelStore.get().selectedAccount)
    .slice(0, 10);
  const now = Date.now();
  const due = ids.filter(
    (id) =>
      otherStale.has(id) || !modelStore.get().otherAccounts[id] || now - (otherLoadedAt.get(id) ?? 0) > OTHERS_TTL_MS,
  );
  const keep = Object.fromEntries(Object.entries(modelStore.get().otherAccounts).filter(([id]) => ids.includes(id)));
  if (!due.length) {
    if (Object.keys(keep).length !== Object.keys(modelStore.get().otherAccounts).length)
      update({ otherAccounts: keep });
    return;
  }
  loadingOthers = true;
  const found: Model['otherAccounts'] = { ...keep };
  for (const id of due) {
    otherStale.delete(id);
    try {
      const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
      if (saved && Array.isArray(saved.messages)) {
        found[id] = {
          name: saved.accountName,
          groups: saved.groups ?? [],
          messages: mergeMessages([], saved.messages),
        };
        otherLoadedAt.set(id, Date.now());
      }
    } catch {
      /* Skip an unreadable account. */
    }
  }
  loadingOthers = false;
  update({ otherAccounts: found });
}
// Switching signs the worker out of the current account and restores the saved session of another one.
export function switchAccount(id: string) {
  if (
    !hasNativeBridge() ||
    !/^\d{1,128}$/.test(id) ||
    (id === modelStore.get().selectedAccount &&
      modelStore.get().status !== 'Chưa kết nối' &&
      modelStore.get().status !== 'Kết nối thất bại' &&
      modelStore.get().status !== 'Đã ngắt kết nối')
  )
    return;
  const current = connectionQueue.next();
  const attemptId = crypto.randomUUID();
  activeAttempt = attemptId;
  autoRestoreStarted = true;
  pending.forEach((item) => item.resolve(false));
  pending.clear();
  update({
    status: 'Đang khôi phục kết nối…',
    qr: null,
    error: null,
    deadline: null,
    selectedAccount: id,
    friends: null,
    friendNames: {},
    messages: [],
    attachments: {},
    groups: [],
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
    cacheStatus: 'loading',
  });
  void connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      // Settings can open before the inbox: without the listener, worker errors never reach the screen.
      await init();
      const saved = await invoke<CachedSnapshot | null>('zalo_cached_load', { account: id });
      if (!connectionQueue.current(current)) return;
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
      const started = await invoke<boolean>('zalo_restore', { attemptId, account: id });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({
          status: 'Chưa kết nối',
          error: 'Phiên của tài khoản này đã hết hạn. Hãy thêm lại tài khoản bằng mã QR.',
        });
      }
    } catch (error) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', error: errorText(error) });
      }
    }
  });
}
// Re-attach previews saved from earlier sessions to cached image messages (they carry no remote URL).
async function hydratePreviews(messages: Message[]) {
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
  update({ status: 'Đang khôi phục kết nối…', error: null });
  await connectionQueue.enqueue(async () => {
    if (!connectionQueue.current(current)) return;
    try {
      // A reload can lose React state while the native worker remains alive: restoring replaces the shown account's worker.
      if (!connectionQueue.current(current)) return;
      const started = await invoke<boolean>('zalo_restore', { attemptId });
      if (!started && connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối' });
      }
    } catch (error) {
      if (connectionQueue.current(current) && acceptsAttempt(activeAttempt, attemptId)) {
        activeAttempt = null;
        update({ status: 'Chưa kết nối', error: errorText(error) });
      }
    }
  });
}
/** `startOpen` shows only the QR dialog and starts the login at once (used from the inbox); `onClosed` fires when that dialog is gone. */
export function ZaloConnect({ startOpen = false, onClosed }: { startOpen?: boolean; onClosed?: () => void } = {}) {
  const state = useZalo();
  const [open, setOpen] = useState(startOpen);
  const [signedOut, setSignedOut] = useState(new Set<string>());
  const [now, setNow] = useState(() => Date.now());
  const dialog = useRef<HTMLDialogElement>(null);
  const queue = useRef(connectionQueue);
  const desktop = hasNativeBridge();
  const active = state.status === 'Đã kết nối · thử nghiệm';
  const loading =
    state.status === 'Đang tạo mã QR…' ||
    state.status === 'Đã quét, chờ xác nhận' ||
    state.status === 'Đang khôi phục kết nối…';
  useEffect(() => {
    if (!startOpen && hasNativeBridge() && !loading) void loadAccounts();
  }, [startOpen, loading, state.status]);
  useEffect(() => {
    if (open && !active && !dialog.current?.open) dialog.current?.showModal();
  }, [open, active]);
  useEffect(() => {
    if (active && open) {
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
      status: 'Đang tạo mã QR…',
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
        // A reload can lose React state while the native worker remains alive.
        await invoke('zalo_stop');
        if (!queue.current.current(current)) return;
        await invoke('zalo_start', { attemptId });
      } catch (error) {
        if (queue.current.current(current)) update({ status: 'Kết nối thất bại', error: errorText(error) });
      }
    });
  }
  function openDialog() {
    if (!desktop) return;
    setOpen(true);
    connect();
  }
  useEffect(() => {
    if (startOpen) {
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
    if (modelStore.get().status !== 'Đã kết nối · thử nghiệm') {
      activeAttempt = null;
      const current = queue.current.next();
      enqueue(async () => {
        try {
          await invoke('zalo_stop');
          if (queue.current.current(current))
            update({
              status: 'Đã ngắt kết nối',
              qr: null,
              deadline: null,
              accountName: null,
              accountStatusText: null,
              accountAvatar: null,
            });
        } catch (error) {
          if (queue.current.current(current)) update({ error: errorText(error) });
        }
      });
    }
  }
  function disconnect(account?: string) {
    const current = queue.current.next();
    return queue.current.enqueue(async () => {
      let running = active && (!account || account === state.selectedAccount);
      const result = await forgetThenStop(
        async () => {
          running = await invoke<boolean>('zalo_forget_session', { account });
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
        cacheStatus: vaultError || stopError ? 'ready' : 'none',
        sending: false,
        accountName: vaultError || stopError ? modelStore.get().accountName : null,
        accountStatusText: vaultError || stopError ? modelStore.get().accountStatusText : null,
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
  return (
    <div>
      {!startOpen && (
        <>
          <div className={ui.connectToolbar}>
            <strong>Tài khoản Zalo</strong>
            <button
              type="button"
              className={ui.btnPrimary}
              onClick={openDialog}
              disabled={!desktop}
              aria-describedby={!desktop ? 'zalo-desktop-required' : undefined}
            >
              Thêm tài khoản
            </button>
          </div>
          {state.accounts.map((account) => {
            const current = account.id === state.selectedAccount;
            const image = state.accountAvatars[account.id] || (current && active ? state.accountAvatar : undefined);
            const name = account.name || (current && state.accountName) || 'Zalo …' + account.id.slice(-4);
            return (
              <article key={account.id} className={ui.accountCard}>
                <span className={ui.accountAvatar}>{image ? <img src={image} alt="" /> : name.slice(0, 1)}</span>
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
                <div className={ui.accountActions}>
                  <AccountChatSettings account={'zalo:' + account.id} name={name} />
                  {!(current && active) && !account.connected && (
                    <button
                      type="button"
                      className={ui.btnSecondary}
                      disabled={loading || !desktop}
                      onClick={() => (signedOut.has(account.id) ? openDialog() : switchAccount(account.id))}
                    >
                      {signedOut.has(account.id) ? 'Đăng nhập' : 'Kết nối'}
                    </button>
                  )}
                  {((current && active) || !signedOut.has(account.id)) && (
                    <LogoutButton disabled={loading || !desktop} logout={() => disconnect(account.id)} />
                  )}
                </div>
              </article>
            );
          })}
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
      {open && (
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
          <button
            type="button"
            className="absolute top-2.5 right-3 size-11 cursor-pointer border-0 bg-transparent text-[28px]! text-[#475467]!"
            aria-label="Đóng"
            onClick={closeDialog}
          >
            ×
          </button>
          <h2 id="zalo-dialog-title">Kết nối Zalo cá nhân</h2>
          {state.qr && !state.error ? (
            <>
              <p className="text-base leading-[1.6] text-[#475467]">Quét mã QR bằng ứng dụng Zalo trên điện thoại.</p>
              <img
                className="mx-auto my-[18px] size-52 rounded-lg border border-[#e4e7ec]"
                src={state.qr}
                alt="Mã QR đăng nhập Zalo"
              />
            </>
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
          {(loading || state.qr || (state.error && state.deadline !== null)) && (
            <p className="mt-2 mb-3.5 text-[15px] leading-[1.6] text-[#475467] [&_strong]:text-[#101828] [&_strong]:tabular-nums">
              Thời gian chờ:{' '}
              <strong aria-label={`Còn ${Math.floor(seconds / 60)} phút ${seconds % 60} giây`}>{countdown}</strong>
            </p>
          )}
          {state.error && (
            <p className="rounded-lg bg-[#fef3f2] p-2.5 text-left text-base leading-[1.6] text-[#b42318]" role="alert">
              {state.error}
            </p>
          )}
          {!loading && !state.qr && !active && (
            <button type="button" className={`${qrButton}`} onClick={connect}>
              Thử lại
            </button>
          )}
          <div className={ui.dialogActions + ' mt-5'}>
            <button type="button" className={`${qrButton}`} onClick={closeDialog}>
              Đóng
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
const VIDEO = /\.(mp4|mov|webm|m4v)$/i;
async function fetchAttachment(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
): Promise<{ filename: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (modelStore.get().status !== 'Đã kết nối · thử nghiệm') throw new Error('Zalo chưa kết nối.');
  const result = await invoke<{ filename: string; data: string; size: number }>('zalo_download_attachment', {
    threadId: thread.threadId,
    group: thread.group,
    messageId,
  });
  if (typeof result.data !== 'string' || typeof result.filename !== 'string')
    throw new Error('Tệp trả về không hợp lệ.');
  const limit = VIDEO.test(result.filename) ? 64 * 1024 * 1024 : 8 * 1024 * 1024;
  if (result.data.length > Math.ceil(limit / 3) * 4 + 8) throw new Error('Tệp vượt giới hạn dung lượng.');
  const binary = atob(result.data);
  if (binary.length > limit) throw new Error('Tệp vượt giới hạn dung lượng.');
  return {
    filename: result.filename,
    bytes: Uint8Array.from(binary, (character) => character.charCodeAt(0)) as Uint8Array<ArrayBuffer>,
  };
}
export async function downloadZaloAttachment(
  thread: Pick<Message, 'threadId' | 'group'>,
  messageId: string,
): Promise<void> {
  const { filename, bytes } = await fetchAttachment(thread, messageId);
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
export async function loadZaloVideo(thread: Pick<Message, 'threadId' | 'group'>, messageId: string): Promise<string> {
  const { filename, bytes } = await fetchAttachment(thread, messageId);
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
export async function sendZaloText(
  thread: Pick<Message, 'threadId' | 'group'>,
  text: string,
  quoteId?: string,
  replyTo?: { sender: string; text: string },
): Promise<boolean> {
  if (!text.trim() || modelStore.get().sending || modelStore.get().status !== 'Đã kết nối · thử nghiệm') return false;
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
    }).catch((event: Error | string) => {
      pending.delete(requestId);
      update({ error: errorText(event), sending: false });
      resolve(false);
    });
  });
}
export async function sendZaloFile(
  thread: Pick<Message, 'threadId' | 'group'>,
  file: File,
  width?: number,
  height?: number,
): Promise<boolean> {
  if (modelStore.get().status !== 'Đã kết nối · thử nghiệm' || modelStore.get().sending || !validChatFile(file))
    return false;
  const owner = modelStore.get().selectedAccount;
  let data: string;
  try {
    data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp.'));
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result.split(',')[1] ?? '')
          : reject(new Error('Không đọc được tệp.'));
      reader.readAsDataURL(file);
    });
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
      preview:
        file.name === 'voice.m4a'
          ? 'data:audio/mp4;base64,' + data
          : /\.gif$/i.test(file.name)
            ? 'data:image/gif;base64,' + data
            : file.name === 'sticker.png'
              ? 'data:image/png;base64,' + data
              : undefined,
    });
    void invoke('zalo_send_file', {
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

export function useZaloThread(thread: Pick<Message, 'threadId' | 'group'>) {
  const zalo = useZalo();
  return {
    threadProfiles: zalo.threadProfiles,
    verifiedDirect: zalo.verifiedDirect,
    selectedAccount: zalo.selectedAccount,
    messages: zalo.messages.filter((message) => message.threadId === thread.threadId && message.group === thread.group),
    attachments: zalo.attachments,
    connected: zalo.status === 'Đã kết nối · thử nghiệm',
    sending: zalo.sending,
    error: zalo.error,
  };
}

export function ZaloInbox({ onOpenSettings, visible = true }: { onOpenSettings: () => void; visible?: boolean }) {
  const state = useZalo();
  const [addingAccount, setAddingAccount] = useState(false);
  // Loads the local cache, then reconnects the saved account once per session so new messages arrive without a click.
  // Only development builds can restore a session (they keep it in a local file); packaged builds never touch the OS keychain here.
  useEffect(() => {
    if (!hasNativeBridge()) return;
    void init()
      .then(() => {
        if (modelStore.get().accounts.length > 0) return autoRestore();
      })
      .catch(() => {});
  }, []);
  // Restoring reads the OS keychain, so it only runs on an explicit reconnect click; otherwise fall back to the QR page.
  function reconnect() {
    autoRestoreStarted = false;
    void autoRestore()
      .catch(() => {})
      .then(() => {
        if (
          modelStore.get().status !== 'Đã kết nối · thử nghiệm' &&
          modelStore.get().status !== 'Đang khôi phục kết nối…'
        )
          onOpenSettings();
      });
  }
  const send = sendZaloText;
  const sendFile = sendZaloFile;
  async function refreshGroups() {
    if (modelStore.get().status !== 'Đã kết nối · thử nghiệm' || modelStore.get().groupSync === 'loading') return;
    update({ groupSync: 'loading', groupSyncError: null });
    try {
      await invoke('zalo_groups_sync');
    } catch {
      update({ groupSync: 'error' });
    }
  }
  async function loadHistory(threadId: string) {
    if (
      modelStore.get().status !== 'Đã kết nối · thử nghiệm' ||
      modelStore.get().history[threadId] === 'loading' ||
      modelStore.get().history[threadId] === 'partial' ||
      !modelStore.get().verifiedGroups.includes(threadId)
    )
      return;
    update({ history: { ...modelStore.get().history, [threadId]: 'loading' } });
    try {
      await invoke('zalo_group_history', { threadId });
    } catch {
      update({ history: { ...modelStore.get().history, [threadId]: 'error' } });
    }
  }
  return (
    <>
      <ConversationZaloPersonalView
        friendNames={state.friendNames}
        visible={visible}
        key={activeAttempt || 'offline'}
        onOpenSettings={reconnect}
        onAddAccount={() => setAddingAccount(true)}
        accounts={state.accounts}
        selectedAccount={state.selectedAccount}
        onSwitchAccount={switchAccount}
        otherAccounts={state.otherAccounts}
        friends={state.friends}
        accountAvatars={state.accountAvatars}
        onLoadAllAccounts={() => loadOtherAccounts()}
        accountName={state.accountName}
        accountAvatar={state.accountAvatar}
        threadProfiles={state.threadProfiles}
        attachments={state.attachments}
        onDownloadAttachment={downloadZaloAttachment}
        onLoadVideo={loadZaloVideo}
        cacheStatus={state.cacheStatus}
        verifiedGroups={state.verifiedGroups}
        verifiedDirect={state.verifiedDirect}
        directVerification={state.directVerification}
        onVerifyDirect={verifyDirect}
        groups={state.groups}
        groupSync={state.groupSync}
        groupSyncError={state.groupSyncError}
        onRefreshGroups={refreshGroups}
        history={state.history}
        onSelectThread={(thread) => {
          update({ selectedThread: `${thread.group ? 'group' : 'user'}:${thread.threadId}` });
          if (!thread.group) void verifyDirect(thread.threadId);
        }}
        onLoadHistory={loadHistory}
        status={state.status}
        messages={state.messages}
        sessionWarning={state.sessionWarning}
        notice={state.notice}
        error={hasNativeBridge() ? state.error : null}
        sending={state.sending}
        onSend={send}
        onSendFile={sendFile}
      />
      {visible && addingAccount && <ZaloConnect startOpen onClosed={() => setAddingAccount(false)} />}
    </>
  );
}
