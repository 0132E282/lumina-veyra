import { createContext } from 'react';
import { foldName, parseMention } from '@/features/chat/ai-commands';
import { hasMultipleSenders, messageKey, type ChannelController } from '@/features/inbox/channel';
import type { ZaloChatMessage } from '@/features/inbox/ConversationZaloPersonalView';

export type Source = { media?: string[]; send?: (text: string) => Promise<boolean>; accountKey: string; threadKey: string; channel: ChannelController['channel'] | 'zalo'; id: string; name: string; owner: string; group: boolean; info: string; lines: string[] };
type Sources = () => Source[];
let current: Sources | undefined;
const listeners = new Set<() => void>();

// The mounted inbox owns these references. Build the list only while using @.
export function registerSources(get: Sources) {
  current = get;
  listeners.forEach(fn => fn());
  return () => { if (current === get) { current = undefined; listeners.forEach(fn => fn()); } };
}
export const sourceSnapshot = () => current;
export function subscribeSources(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function append(source: Source, message: { sender: string; self: boolean; text: string }) {
  if (!message.text.trim()) return;
  source.lines.push((message.self ? 'Tôi' : message.sender || source.name) + ' · ' + message.text.slice(0, 600));
  if (source.lines.length > 10) source.lines.shift();
}

type ZaloData = {
  attachments?: Record<string,{preview?:string}>;
  status: string; verifiedDirect: string[]; verifiedGroups: string[];
  onSend: (thread: { threadId: string; group: boolean }, text: string) => Promise<boolean>;
  selectedAccount: string | null; accounts: { id: string; name: string | null }[];
  messages: ZaloChatMessage[]; groups: { id: string; name: string | null }[];
  threadProfiles: Record<string, { name?: string }>; friends: string[] | null;
};
export function inboxSources(zalo: ZaloData, channels: ChannelController[]) {
  const rows: Source[] = [];
  const account = zalo.selectedAccount;
  if (account) {
    const owner = 'Zalo · ' + (zalo.accounts.find(a => a.id === account)?.name || account);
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
      const next: Source = { channel: 'zalo', accountKey: 'zalo:' + account, threadKey: key, id: JSON.stringify(['zalo', account, key]), owner, group,
        name: profile?.name || name || (group ? 'Nhóm ' : 'Liên hệ ') + id,
        info: !group && friends.has(id) ? 'Bạn bè' : '', lines: [] };
      if (zalo.status === 'Đã kết nối · thử nghiệm' && verified[group ? 1 : 0].has(id))
        next.send = text => zalo.onSend({ threadId: id, group }, text);
      byThread.set(key, next);
      return next;
    }
    for (const group of zalo.groups) get(group.id, true, group.name ?? undefined);
    for (const m of zalo.messages) {
      if (m.accountId && m.accountId !== account) continue;
      const row = get(m.threadId, m.group, m.group || m.self ? undefined : m.sender);
      const preview = zalo.attachments?.[row.threadKey + ':' + m.id]?.preview;
      if (preview && !m.accountId && zalo.status === 'Đã kết nối · thử nghiệm') (row.media ??= []).push(preview);
      if (m.group && !m.self && m.senderId && m.sender) get(m.senderId, false, m.sender);
      if (!m.kind && !m.unsupported) append(row, m);
    }
    for (const [key, profile] of Object.entries(zalo.threadProfiles)) {
      if (key.startsWith('user:') && profile.name) get(key.slice(5), false, profile.name);
    }
    rows.push(...byThread.values());
  }
  for (const c of channels) {
    const owners = new Map(c.accounts.map(a => [a.id, a]));
    for (const t of c.threads) {
      const a = owners.get(t.accountId);
      if (!a || (a.id === 'personal' && !a.backgroundId)) continue;
      const messages = c.messages[messageKey(a.id, t.id)] ?? [];
      const row: Source = { channel: c.channel, accountKey: a.backgroundId || c.channel + ':' + a.id, threadKey: t.id, id: JSON.stringify([c.channel, a.backgroundId || a.id, t.id]),
        owner: c.label + ' · ' + (c.channel === 'mail' ? a.id : a.name || a.id), name: t.name,
        group: t.mail ? t.mail.senders.length > 1 : t.group ?? hasMultipleSenders(messages),
        info: t.mail ? [t.mail.subject, ...t.mail.senders].filter(Boolean).join(' · ') : '', lines: [] };
      if (c.channel === 'messenger' && a.connected && (c.canSendThread?.(a.id, t.id) ?? c.canSendTo?.(a.id) ?? c.canSend))
        row.send = text => c.send(a.id, t.id, text);
      if (c.channel !== 'mail' && a.connected) {
        for (const m of messages) if (m.image) (row.media ??= []).push(m.image);
      }
      for (const m of messages) if (!m.kind && !m.delivery) {
        if (c.channel === 'mail') row.lines.push((m.id.startsWith('preview-') ? 'Xem trước · ' : '') + m.sender + ' · ' + m.text);
        else append(row, m);
      }
      if (!messages.length && t.preview) row.lines.push('Xem trước · ' + t.preview.slice(0, 600));
      rows.push(row);
    }
  }
  return rows;
}

export type AIStart = { name: string; sourceId: string; draft: string };
export const OpenAIChat = createContext<((request: AIStart) => void) | null>(null);

export function findSources(rows: Source[], mention: NonNullable<ReturnType<typeof parseMention>>, command?: string, accountKey?: string) {
  const { query, channel } = mention;
  const first: Source[] = [], rest: Source[] = [];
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
