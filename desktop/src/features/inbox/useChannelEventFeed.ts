import type { ChannelController, ChannelThread } from '@/features/inbox/channel';
import { cleanCallText } from '@/features/inbox/call-text';
import { toMs } from '@/features/inbox/chat-time';
import { firstRanked } from '@/features/inbox/inbox-index';
import { MessageEvents } from '@/features/inbox/message-events';
import {
  accountNotice,
  applyNotificationSettings,
  chatMuted,
  loadNotificationSettings,
} from '@/features/inbox/notification-settings';
import type { OpenConversationTarget } from '@/features/inbox/open-conversation';
import { mentionsAccount } from '@/features/inbox/unread-count';
import { bubbleForIncoming } from '@/features/inbox/popup-chats';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import type { JsonObject } from '@/shared/json';
import { invoke as cliInvoke } from '@/shared/cliBridge';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';

type ZaloMessage = {
  id: string;
  threadId: string;
  group: boolean;
  accountId?: string;
  sender: string;
  text: string;
  timestamp: string;
  self: boolean;
};

const publish = (event: JsonObject) => {
  void cliInvoke('events_publish', { event }).catch(() => {});
};
/** Group message (scope unset = "mentions"): only a text with "@<account name>" counts. Without a known name we cannot tell, so it still notifies. */
export function groupNoticeAllowed(scope: string | null = null, text: string, accountName?: string | null) {
  const name = accountName?.trim();
  if (scope === 'all' || !name || name.length < 2) return true;
  return mentionsAccount(text, name);
}
const notify = (
  accountId: string,
  eventId: string,
  sender: string,
  text: string,
  avatar?: string | null,
  target?: OpenConversationTarget,
) => {
  void invoke('notifications_message', {
    accountId,
    eventId,
    sender,
    text,
    ...(avatar ? { avatar } : {}),
    ...(target ? { target } : {}),
  }).catch(() => {});
};

type FeedChannel = 'messenger' | 'mail' | 'linkedin' | 'discord';

function rankedThreads(rows: ChannelThread[]) {
  return firstRanked(rows, 60, (left, right) => right.timestamp - left.timestamp).map((thread) => ({
    id: thread.id,
    accountId: thread.accountId,
    name: thread.name,
    preview: cleanCallText(thread.preview),
    timestamp: thread.timestamp,
    unread: !!thread.unread,
  }));
}

function incomingThread(channel: FeedChannel, thread: ChannelThread, owner: string) {
  notify(owner, `${thread.id}:${thread.timestamp}`, thread.name, cleanCallText(thread.preview), null, {
    channel,
    accountId: thread.accountId,
    threadId: thread.id,
    ...(thread.group ? { group: true } : {}),
  });
  if (channel === 'messenger')
    bubbleForIncoming('messenger', {
      key: `messenger:${thread.accountId}:${thread.id}`,
      channel: 'messenger',
      name: thread.name,
      ...(thread.avatar ? { avatar: thread.avatar } : {}),
      threadId: thread.id,
      accountId: thread.accountId,
      group: !!thread.group,
    });
}
function latestZaloMessages(messages: ZaloMessage[], account: (message: ZaloMessage) => string) {
  const last = new Map<string, ZaloMessage>();
  for (const message of messages) {
    const key = `${account(message)}:${message.group ? 'g' : 'u'}:${message.threadId}`;
    const prev = last.get(key);
    if (!prev || toMs(message.timestamp) >= toMs(prev.timestamp)) last.set(key, message);
  }
  return last;
}

// Feeds the live WebSocket (cli/src/services/feed.rs) with what the inbox already knows about every channel. Personal Messenger is published natively.
export function useChannelEventFeed(
  controllers: Record<'messenger' | 'mail' | 'linkedin' | 'discord', ChannelController>,
  zalo: {
    messages: ZaloMessage[];
    accountId: string | null;
    threadName: (message: ZaloMessage) => string;
    accountName?: (accountId: string) => string | null;
    threadAvatar?: (message: ZaloMessage) => string | null;
  },
) {
  const sent = useRef(new Map<string, string>());
  const mountedAt = useRef(Math.floor(Date.now() / 1000) * 1000);
  const [events] = useState(() => new MessageEvents());
  const { messenger, mail, linkedin, discord } = controllers;
  const stamps = useRef(new Map<string, number>());
  const primed = useRef(new Set<string>());
  useEffect(() => {
    applyNotificationSettings(loadNotificationSettings());
  }, []);

  function notifyNewThreads(channel: FeedChannel, rows: ChannelThread[]) {
    const accounts = new Set<string>();
    for (const thread of rows) {
      const key = `${channel}|${thread.accountId}`;
      accounts.add(key);
      const owner = channel === 'discord' ? `discord:personal:${thread.accountId}` : `${channel}:${thread.accountId}`;
      const id = `${key}|${thread.id}`,
        before = stamps.current.get(id);
      if (
        primed.current.has(key) &&
        thread.unread &&
        (channel === 'mail' || !chatMuted(owner, thread.id)) &&
        (before == null ? thread.timestamp >= mountedAt.current : thread.timestamp > before)
      ) {
        incomingThread(channel, thread, owner);
      }
      stamps.current.set(id, thread.timestamp);
    }
    for (const key of accounts) primed.current.add(key);
  }

  useEffect(() => {
    if (!isTauri()) return;
    for (const [channel, controller] of [
      ['messenger', messenger],
      ['mail', mail],
      ['linkedin', linkedin],
      ['discord', discord],
    ] as const) {
      const rows =
        channel === 'messenger'
          ? controller.threads.filter((thread: ChannelThread) => !isPersonalAccountId(thread.accountId))
          : controller.threads;
      const threads = rankedThreads(rows);
      notifyNewThreads(channel, rows);
      const json = JSON.stringify(threads);
      if ((sent.current.get(channel) ?? '[]') === json) continue;
      sent.current.set(channel, json);
      publish({ type: 'threads', channel, source: 'inbox', threads });
    }
  }, [messenger.threads, mail.threads, linkedin.threads, discord.threads]);

  useEffect(() => {
    if (!isTauri()) return;
    const account = (message: ZaloMessage) => message.accountId ?? zalo.accountId ?? 'current';
    const last = latestZaloMessages(zalo.messages, account);
    const threads = firstRanked(last.values(), 60, (left, right) => toMs(right.timestamp) - toMs(left.timestamp)).map(
      (message) => ({
        id: message.threadId,
        accountId: account(message),
        name: zalo.threadName(message),
        preview: cleanCallText(message.text),
        timestamp: toMs(message.timestamp),
        unread: false,
      }),
    );
    const json = JSON.stringify(threads);
    if ((sent.current.get('zalo') ?? '[]') !== json) {
      sent.current.set('zalo', json);
      publish({ type: 'threads', channel: 'zalo', source: 'chats', threads });
    }
    for (const { message: messageItem, eventId } of events.collect(zalo.messages, zalo.accountId ?? 'current')) {
      if (
        !messageItem.self &&
        toMs(messageItem.timestamp) >= mountedAt.current &&
        !chatMuted('zalo:' + account(messageItem), (messageItem.group ? 'group:' : 'user:') + messageItem.threadId) &&
        (!messageItem.group ||
          groupNoticeAllowed(
            accountNotice('zalo:' + account(messageItem)).notifyScope,
            messageItem.text,
            zalo.accountName?.(account(messageItem)),
          ))
      )
        notify(
          `zalo:${account(messageItem)}`,
          eventId,
          messageItem.sender,
          cleanCallText(messageItem.text),
          zalo.threadAvatar?.(messageItem),
          {
            channel: 'zalo',
            accountId: account(messageItem),
            threadId: messageItem.threadId,
            ...(messageItem.group ? { group: true } : {}),
          },
        );
      publish({
        type: 'message',
        channel: 'zalo',
        accountId: account(messageItem),
        threadId: messageItem.threadId,
        sender: messageItem.sender,
        text: messageItem.text,
        at: toMs(messageItem.timestamp),
        self: messageItem.self,
      });
    }
  }, [events, zalo.messages, zalo.accountId]);
}
