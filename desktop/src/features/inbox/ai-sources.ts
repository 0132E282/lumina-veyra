import { foldName, parseMention } from '@/features/chat/ai-commands';
import { toMs } from '@/features/inbox/chat-time';
import { hasMultipleSenders, messageKey, type ChannelController } from '@/features/inbox/channel';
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
const sourceStore = createStore<Sources | undefined>('aiSources', undefined);

// The mounted inbox owns these references. Build the list only while using @.
export function registerSources(get: Sources) {
  sourceStore.set(get);
  return () => {
    if (sourceStore.get() === get) sourceStore.set(undefined);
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
    quoteId?: string,
    replyTo?: { sender: string; text: string },
    automated?: boolean,
    expectedAccount?: string,
  ) => Promise<boolean>;
  selectedAccount: string | null;
  accounts: { id: string; name: string | null }[];
  messages: ZaloChatMessage[];
  groups: { id: string; name: string | null }[];
  threadProfiles: Record<string, { name?: string }>;
  friends: string[] | null;
};
export function inboxSources(zalo: ZaloData, channels: ChannelController[]) {
  const rows: Source[] = [];
  const account = zalo.selectedAccount;
  if (account) {
    const owner = 'Zalo · ' + (zalo.accounts.find((item) => item.id === account)?.name || account);
    const verified = [new Set(zalo.verifiedDirect), new Set(zalo.verifiedGroups)] as const;
    const friends = new Set(zalo.friends);
    const byThread = new Map<string, Source>();
    function get(id: string, group: boolean, name?: string) {
      const key = (group ? 'group:' : 'user:') + id;
      const profile = zalo.threadProfiles[key];
      const row = byThread.get(key);
      if (row) {
        if (!group && name && !profile?.name) row.name = name;
        return row;
      }
      const next: Source = {
        channel: 'zalo',
        accountKey: 'zalo:' + account,
        threadKey: key,
        id: JSON.stringify(['zalo', account, key]),
        owner,
        group,
        name: profile?.name || name || (group ? 'Nhóm ' : 'Liên hệ ') + id,
        info: !group && friends.has(id) ? 'Bạn bè' : '',
        lines: [],
      };
      if (zalo.status === 'Đã kết nối · thử nghiệm' && verified[group ? 1 : 0].has(id)) {
        next.send = (text) => zalo.onSend({ threadId: id, group }, text);
        const sender = account!;
        next.sendAuto = (text) => zalo.onSend({ threadId: id, group }, text, undefined, undefined, true, sender);
      }
      byThread.set(key, next);
      return next;
    }
    for (const group of zalo.groups) get(group.id, true, group.name ?? undefined);
    for (const chatMessage of zalo.messages) {
      if (chatMessage.accountId && chatMessage.accountId !== account) continue;
      const row = get(
        chatMessage.threadId,
        chatMessage.group,
        chatMessage.group || chatMessage.self ? undefined : chatMessage.sender,
      );
      const preview = zalo.attachments?.[row.threadKey + ':' + chatMessage.id]?.preview;
      if (preview && !chatMessage.accountId && zalo.status === 'Đã kết nối · thử nghiệm')
        (row.media ??= []).push(preview);
      if (chatMessage.group && !chatMessage.self && chatMessage.senderId && chatMessage.sender)
        get(chatMessage.senderId, false, chatMessage.sender);
      const readable = !chatMessage.kind && !chatMessage.unsupported;
      mark(row, chatMessage, readable ? chatMessage.text : '');
      if (readable) append(row, chatMessage);
    }
    for (const [key, profile] of Object.entries(zalo.threadProfiles)) {
      if (key.startsWith('user:') && profile.name) get(key.slice(5), false, profile.name);
    }
    rows.push(...byThread.values());
  }
  for (const controller of channels) {
    const owners = new Map(controller.accounts.map((account) => [account.id, account]));
    for (const thread of controller.threads) {
      const account = owners.get(thread.accountId);
      if (!account || (isPersonalAccountId(account.id) && !account.backgroundId)) continue;
      const messages = controller.messages[messageKey(account.id, thread.id)] ?? [];
      const row: Source = {
        channel: controller.channel,
        accountKey: account.backgroundId || controller.channel + ':' + account.id,
        threadKey: thread.id,
        id: JSON.stringify([controller.channel, account.backgroundId || account.id, thread.id]),
        owner: controller.label + ' · ' + (controller.channel === 'mail' ? account.id : account.name || account.id),
        name: thread.name,
        group: thread.mail ? thread.mail.senders.length > 1 : (thread.group ?? hasMultipleSenders(messages)),
        info: thread.mail ? [thread.mail.subject, ...thread.mail.senders].filter(Boolean).join(' · ') : '',
        lines: [],
      };
      if (
        controller.channel === 'messenger' &&
        account.connected &&
        (controller.canSendThread?.(account.id, thread.id) ?? controller.canSendTo?.(account.id) ?? controller.canSend)
      )
        row.send = row.sendAuto = (text) => controller.send(account.id, thread.id, text);
      if (controller.channel !== 'mail' && account.connected) {
        for (const message of messages) if (message.image) (row.media ??= []).push(message.image);
      }
      // Thư và hội thoại chưa mở: dựa vào dòng xem trước của tin chưa đọc.
      if (thread.unread && (controller.channel === 'mail' || !messages.length))
        row.last = {
          self: false,
          text: [thread.mail?.subject, thread.preview].filter(Boolean).join(' · '),
          at: thread.timestamp,
        };
      for (const message of messages)
        if (!message.delivery && controller.channel !== 'mail') mark(row, message, message.kind ? '' : message.text);
      for (const message of messages)
        if (!message.kind && !message.delivery) {
          if (controller.channel === 'mail')
            row.lines.push(
              (message.id.startsWith('preview-') ? 'Xem trước · ' : '') + message.sender + ' · ' + message.text,
            );
          else append(row, message);
        }
      if (!messages.length && thread.preview) row.lines.push('Xem trước · ' + thread.preview.slice(0, 600));
      rows.push(row);
    }
  }
  return rows;
}

export type AIStart = { name: string; sourceId: string; draft: string };
export const OpenAIChat = createContext<((request: AIStart) => void) | null>(null);

export function findSources(
  rows: Source[],
  mention: NonNullable<ReturnType<typeof parseMention>>,
  command?: string,
  accountKey?: string,
) {
  const { query, channel } = mention;
  const first: Source[] = [],
    rest: Source[] = [];
  for (const row of rows) {
    if ((accountKey && row.accountKey !== accountKey) || (channel && channel !== row.channel)) continue;
    if (command === 'message' && !row.send) continue;
    if ((command === 'group' && !row.group) || (command === 'profile' && row.group)) continue;
    const name = foldName(row.name);
    if (name.startsWith(query)) first.push(row);
    else if (rest.length < 30 && (name.includes(query) || foldName(row.info).includes(query))) rest.push(row);
    if (first.length === 30) break;
  }
  return first.concat(rest).slice(0, 30);
}
