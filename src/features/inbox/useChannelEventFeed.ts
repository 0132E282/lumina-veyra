import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ChannelController, ChannelThread } from '@/features/inbox/channel';
import { chatMuted, applyNotificationSettings, loadNotificationSettings } from '@/features/inbox/notification-settings';
import { MessageEvents } from '@/features/inbox/message-events';
import { toMs } from '@/features/inbox/chat-time';
import { firstRanked } from '@/features/inbox/inbox-index';
import { bubbleForIncoming } from '@/features/inbox/popup-chats';

type ZaloMessage = { id: string; threadId: string; group: boolean; accountId?: string; sender: string; text: string; timestamp: string; self: boolean };

const publish = (event: Record<string, unknown>) => { void invoke('events_publish', { event }).catch(() => {}); };
const notify = (accountId: string, eventId: string, sender: string, text: string) => { void invoke('notifications_message', { accountId, eventId, sender, text }).catch(() => {}); };

// Feeds the live WebSocket (events.rs) with what the inbox already knows about every channel. Personal Messenger is published natively.
export function useChannelEventFeed(controllers: Record<'messenger' | 'mail' | 'linkedin', ChannelController>, zalo: { messages: ZaloMessage[]; accountId: string | null; threadName: (m: ZaloMessage) => string }) {
  const sent = useRef(new Map<string, string>());
  const mountedAt = useRef(Math.floor(Date.now() / 1000) * 1000);
  const [events] = useState(() => new MessageEvents());
  const { messenger, mail, linkedin } = controllers;
  const stamps = useRef(new Map<string, number>());
  const primed = useRef(new Set<string>());
  useEffect(() => { applyNotificationSettings(loadNotificationSettings()); }, []);

  useEffect(() => {
    if (!isTauri()) return;
    for (const [channel, controller] of [['messenger', messenger], ['mail', mail], ['linkedin', linkedin]] as const) {
      const rows = channel === 'messenger' ? controller.threads.filter((t: ChannelThread) => t.accountId !== 'personal') : controller.threads;
      const threads = firstRanked(rows, 60, (a, b) => b.timestamp - a.timestamp)
        .map((t) => ({ id: t.id, accountId: t.accountId, name: t.name, preview: t.preview, timestamp: t.timestamp, unread: !!t.unread }));
      // A thread that is unread and newer than the last time we looked carries a new incoming message.
      const accounts = new Set<string>();
      for (const t of rows) {
        const key = `${channel}|${t.accountId}`;
        accounts.add(key);
        const id = `${key}|${t.id}`, before = stamps.current.get(id);
        if (primed.current.has(key) && t.unread && (channel === 'mail' || !chatMuted(channel + ':' + t.accountId, t.id)) && (before === undefined ? t.timestamp >= mountedAt.current : t.timestamp > before)) {
          notify(`${channel}:${t.accountId}`, `${t.id}:${t.timestamp}`, t.name, t.preview);
          if (channel === 'messenger') bubbleForIncoming('messenger', { key: `messenger:${t.accountId}:${t.id}`, channel: 'messenger', name: t.name, ...(t.avatar ? { avatar: t.avatar } : {}), threadId: t.id, accountId: t.accountId, group: false });
        }
        stamps.current.set(id, t.timestamp);
      }
      for (const key of accounts) primed.current.add(key);
      const json = JSON.stringify(threads);
      if ((sent.current.get(channel) ?? '[]') === json) continue;
      sent.current.set(channel, json);
      publish({ type: 'threads', channel, source: 'inbox', threads });
    }
  }, [messenger.threads, mail.threads, linkedin.threads]);

  useEffect(() => {
    if (!isTauri()) return;
    const account = (m: ZaloMessage) => m.accountId ?? zalo.accountId ?? 'current';
    const last = new Map<string, ZaloMessage>();
    for (const m of zalo.messages) { const key = `${account(m)}:${m.group ? 'g' : 'u'}:${m.threadId}`; const prev = last.get(key); if (!prev || toMs(m.timestamp) >= toMs(prev.timestamp)) last.set(key, m); }
    const threads = firstRanked(last.values(), 60, (a, b) => toMs(b.timestamp) - toMs(a.timestamp))
      .map((m) => ({ id: m.threadId, accountId: account(m), name: zalo.threadName(m), preview: m.text, timestamp: toMs(m.timestamp), unread: false }));
    const json = JSON.stringify(threads);
    if ((sent.current.get('zalo') ?? '[]') !== json) { sent.current.set('zalo', json); publish({ type: 'threads', channel: 'zalo', source: 'chats', threads }); }
    for (const { message: m, eventId } of events.collect(zalo.messages, zalo.accountId ?? 'current')) {
      if (!m.self && toMs(m.timestamp) >= mountedAt.current && !chatMuted('zalo:' + account(m), (m.group ? 'group:' : 'user:') + m.threadId)) notify(`zalo:${account(m)}`, eventId, m.sender, m.text);
      publish({ type: 'message', channel: 'zalo', accountId: account(m), threadId: m.threadId, sender: m.sender, text: m.text, at: toMs(m.timestamp), self: m.self });
    }
  }, [events, zalo.messages, zalo.accountId]);
}
