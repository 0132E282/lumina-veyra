import { foldName } from '@/features/chat/ai-commands';
import { toMs } from '@/features/inbox/chat-time';
import {
  hasMultipleSenders,
  messageKey,
  type ChannelController,
  type ChannelMessage,
  type ChannelAccount,
  type ChannelThread,
} from '@/features/inbox/channel';
import type { ZaloChatMessage } from '@/features/inbox/ConversationZaloPersonalView';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import { createStore } from '@/store/createStore';
import { createContext } from 'react';

export type Source = {
  media?: string[];
  send?: (text: string) => Promise<boolean>;
  accountKey: string;
  threadKey: string;
  channel: ChannelController['channel'] | 'zalo';
  id: string;
  name: string;
  owner: string;
  group: boolean;
  avatar?: string;
  info: string;
  lines: string[];
  /** Mọi tin đã tải (lines chỉ giữ 10 tin cuối) cho Lumina AI đọc. */
  history?: string[];
  /** Tin mới nhất đã tải, để tự trả lời; `text` rỗng khi là ảnh, sticker… */
  last?: { self: boolean; text: string; at: number };
  /** Gửi tự động: đúng tài khoản đã giao và qua lớp chặn quyền của dịch vụ. */
  sendAuto?: (text: string) => Promise<boolean>;
};
type Sources = () => Source[];
const sourceStore = createStore<Sources | null>('aiSources', null);

// The mounted inbox owns these references. Build the list only while using @.
export function registerSources(get: Sources) {
  sourceStore.set(get);
  return () => {
    if (sourceStore.get() === get) sourceStore.set(null);
  };
}
export const sourceSnapshot = () => sourceStore.get();
export const subscribeSources = (fn: () => void) => sourceStore.subscribe(fn);

function mark(source: Source, message: { self: boolean; timestamp: string }, text: string) {
  const at = toMs(message.timestamp);
  if (!source.last || at >= source.last.at) source.last = { self: message.self, text, at };
}

function append(source: Source, message: { sender: string; self: boolean; text: string }) {
  if (!message.text.trim()) return;
  const line = (message.self ? 'Tôi' : message.sender || source.name) + ' · ' + message.text.slice(0, 600);
  (source.history ??= []).push(line);
  source.lines.push(line);
  if (source.lines.length > 10) source.lines.shift();
}

type ZaloData = {
  attachments?: Record<string, { preview?: string }>;
  status: string;
  verifiedDirect: string[];
  verifiedGroups: string[];
  onSend: (
    thread: { threadId: string; group: boolean },
    text: string,
    quoteId?: string | null,
    replyTo?: { sender: string; text: string } | null,
    automated?: boolean,
    expectedAccount?: string,
  ) => Promise<boolean>;
  selectedAccount: string | null;
  accounts: { id: string; name: string | null }[];
  messages: ZaloChatMessage[];
  groups: { id: string; name: string | null }[];
  threadProfiles: Record<string, { name?: string; image?: string }>;
  friends: string[] | null;
};
export function inboxSources(zalo: ZaloData, channels: ChannelController[]) {
  const rows = zalo.selectedAccount ? zaloSources(zalo, zalo.selectedAccount) : [];
  for (const controller of channels) appendChannelSources(controller, rows);
  return rows;
}

function addZaloMessage(row: Source, chatMessage: ZaloChatMessage, zalo: ZaloData) {
  const preview = zalo.attachments?.[row.threadKey + ':' + chatMessage.id]?.preview;
  if (preview && !chatMessage.accountId && zalo.status === 'Đã kết nối · thử nghiệm') (row.media ??= []).push(preview);
  const readable = !chatMessage.kind && !chatMessage.unsupported;
  mark(row, chatMessage, readable ? chatMessage.text : '');
  if (readable) append(row, chatMessage);
}

function zaloSources(zalo: ZaloData, account: string) {
  const owner = 'Zalo · ' + (zalo.accounts.find((item) => item.id === account)?.name || account);
  const verified = [new Set(zalo.verifiedDirect), new Set(zalo.verifiedGroups)] as const;
  const friends = new Set(zalo.friends);
  const byThread = new Map<string, Source>();
  function createZaloSource(id: string, group: boolean, key: string, name?: string | null): Source {
    return {
      channel: 'zalo',
      accountKey: 'zalo:' + account,
      threadKey: key,
      id: JSON.stringify(['zalo', account, key]),
      owner,
      group,
      name: name || (group ? 'Nhóm ' : 'Liên hệ ') + id,
      ...(zalo.threadProfiles[key]?.image && { avatar: zalo.threadProfiles[key].image }),
      info: !group && friends.has(id) ? 'Bạn bè' : '',
      lines: [],
    };
  }
  function get(id: string, group: boolean, name?: string | null) {
    const key = (group ? 'group:' : 'user:') + id;
    const profile = zalo.threadProfiles[key];
    const row = byThread.get(key);
    if (row) {
      if (!group && name && !profile?.name) row.name = name;
      return row;
    }
    const next = createZaloSource(id, group, key, profile?.name || name);
    if (zalo.status === 'Đã kết nối · thử nghiệm' && verified[group ? 1 : 0].has(id)) {
      next.send = (text) => zalo.onSend({ threadId: id, group }, text);
      const sender = account;
      next.sendAuto = (text) => zalo.onSend({ threadId: id, group }, text, null, null, true, sender);
    }
    byThread.set(key, next);
    return next;
  }
  function addNamedProfiles() {
    for (const [key, profile] of Object.entries(zalo.threadProfiles)) {
      if (key.startsWith('user:') && profile.name) get(key.slice(5), false, profile.name);
    }
  }
  for (const group of zalo.groups) get(group.id, true, group.name);
  for (const chatMessage of zalo.messages) {
    if (chatMessage.accountId && chatMessage.accountId !== account) continue;
    const row = get(
      chatMessage.threadId,
      chatMessage.group,
      chatMessage.group || chatMessage.self ? null : chatMessage.sender,
    );
    addZaloMessage(row, chatMessage, zalo);
    if (chatMessage.group && !chatMessage.self && chatMessage.senderId && chatMessage.sender)
      get(chatMessage.senderId, false, chatMessage.sender);
  }
  addNamedProfiles();
  return [...byThread.values()];
}

function threadSource(
  controller: ChannelController,
  thread: ChannelThread,
  account: ChannelAccount,
  messages: ChannelMessage[],
): Source {
  return {
    channel: controller.channel,
    accountKey: account.backgroundId || controller.channel + ':' + account.id,
    threadKey: thread.id,
    id: JSON.stringify([controller.channel, account.backgroundId || account.id, thread.id]),
    owner: controller.label + ' · ' + (controller.channel === 'mail' ? account.id : account.name || account.id),
    name: thread.name,
    ...(thread.avatar && { avatar: thread.avatar }),
    group: thread.mail ? thread.mail.senders.length > 1 : (thread.group ?? hasMultipleSenders(messages)),
    info: thread.mail ? [thread.mail.subject, ...thread.mail.senders].filter(Boolean).join(' · ') : '',
    lines: [],
  };
}

function addChannelMessage(row: Source, message: ChannelMessage, connected: boolean) {
  if (row.channel !== 'mail' && connected && message.image) (row.media ??= []).push(message.image);
  if (message.delivery) return;
  if (row.channel !== 'mail') {
    mark(row, message, message.kind ? '' : message.text);
    if (!message.kind) append(row, message);
    return;
  }
  appendMailLine(row, message);
}

function appendMailLine(row: Source, message: ChannelMessage) {
  if (message.kind) return;
  const prefix = message.id.startsWith('preview-') ? 'Xem trước · ' : '';
  row.lines.push(prefix + message.sender + ' · ' + message.text);
}

function addThreadHistory(row: Source, thread: ChannelThread, messages: ChannelMessage[], connected: boolean) {
  // Thư và hội thoại chưa mở: dựa vào dòng xem trước của tin chưa đọc.
  if (thread.unread && (row.channel === 'mail' || !messages.length))
    row.last = {
      self: false,
      text: [thread.mail?.subject, thread.preview].filter(Boolean).join(' · '),
      at: thread.timestamp,
    };
  for (const message of messages) addChannelMessage(row, message, connected);
  if (!messages.length && thread.preview) row.lines.push('Xem trước · ' + thread.preview.slice(0, 600));
}

function appendChannelSources(controller: ChannelController, rows: Source[]) {
  const owners = new Map(controller.accounts.map((account) => [account.id, account]));
  for (const thread of controller.threads) {
    const account = owners.get(thread.accountId);
    if (!account || (isPersonalAccountId(account.id) && !account.backgroundId)) continue;
    const messages = controller.messages[messageKey(account.id, thread.id)] ?? [];
    const row = threadSource(controller, thread, account, messages);
    if (
      controller.channel === 'messenger' &&
      account.connected &&
      (controller.canSendThread?.(account.id, thread.id) ?? controller.canSendTo?.(account.id) ?? controller.canSend)
    )
      row.send = row.sendAuto = (text) => controller.send(account.id, thread.id, text);
    addThreadHistory(row, thread, messages, account.connected);
    rows.push(row);
  }
}

export type AIStart = { name: string; sourceId: string; draft: string };
export const OpenAIChat = createContext<((request: AIStart) => void) | null>(null);

function matchesSourceCommand(row: Source, command?: string) {
  if (command === 'message') return Boolean(row.send);
  if (command === 'group') return row.group;
  if (command === 'profile') return !row.group;
  return true;
}

export function findSources(
  rows: Source[],
  mention: { query: string; channel?: string | null },
  command?: string,
  accountKey?: string,
) {
  const { query, channel } = mention;
  const first: Source[] = [],
    rest: Source[] = [];
  for (const row of rows) {
    if ((accountKey && row.accountKey !== accountKey) || (channel && channel !== row.channel)) continue;
    if (!matchesSourceCommand(row, command)) continue;
    const name = foldName(row.name);
    // Dán “@ID” chép từ hồ sơ: tìm đúng người theo ID.
    if (/^\d{6,}$/.test(query) && row.threadKey.endsWith(query)) {
      first.push(row);
      continue;
    }
    if (name.startsWith(query)) first.push(row);
    else if (rest.length < 30 && (name.includes(query) || foldName(row.info).includes(query))) rest.push(row);
    if (first.length === 30) break;
  }
  return first.concat(rest).slice(0, 30);
}
