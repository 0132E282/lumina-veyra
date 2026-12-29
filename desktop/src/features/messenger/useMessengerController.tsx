import { confirmDialog } from '@/shared/confirm';
import type { ChannelController, ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { messageKey } from '@/features/inbox/channel';
import {
  fileFromText,
  isPersonalAccountId,
  messageBody,
  messageKind,
  personalAccountId,
  personalOwnerFor,
  previewText,
  replyWindow,
} from '@/features/messenger/helpers.mjs';
import {
  forgetMessengerPage,
  openMessengerConversation,
  refreshAllConversations,
  sendMessengerText,
  setMessengerActive,
  setMessengerBackground,
  useMessenger,
  type MessengerMessage,
} from '@/features/messenger/Messenger';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { MessengerPinForm } from '@/features/messenger/MessengerPinForm';
import { downloadMessengerFile } from '@/features/messenger/personalFile';
import { UNSEND_ERRORS, unsendMessengerMessage } from '@/features/messenger/personalUnsend';
import { pendingSelfUpdate, personalPreview, type LastMessage } from '@/features/messenger/personalPreview';
import { historyKey, mergeHistory } from '@/features/messenger/personalHistory';
import { parseReadReceipts } from '@/features/messenger/readReceipts';
import { messagingEnabled, useMessagingChanges } from '@/features/messenger/messaging-setting';
import { usePersonalMessenger } from '@/features/messenger/usePersonalMessenger';
import { mentionsAccount } from '@/features/inbox/unread-count';
import { useMemo, useRef, useState } from 'react';

/** A file message read from the page becomes a file card (name, and size when the page shows it). */
function fileFields(text: string): Pick<ChannelMessage, 'files' | 'fileSizes'> {
  const file = fileFromText(text);
  return file ? { files: [file.name], fileSizes: [file.size ?? ''] } : {};
}

const STAMP_KEY = 'messenger-personal-stamps';
function loadStamps(): Record<string, { sig: string; ts: number }> {
  try {
    const value = JSON.parse(localStorage.getItem(STAMP_KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
function saveStamps(map: Map<string, { sig: string; ts: number }>) {
  try {
    localStorage.setItem(STAMP_KEY, JSON.stringify(Object.fromEntries([...map].slice(-300))));
  } catch {
    /* Storage is optional. */
  }
}
const ACK_KEY = 'messenger-unread-acked'; // per account: signatures of unread conversations the user already looked at
const personalSig = (item: { id: string; preview: string }) => `${item.id}|${item.preview}`;
const pageSig = (item: { id: string; updatedTime: number }) => `${item.id}|${item.updatedTime}`;
function toChannelMessage(message: MessengerMessage, partnerName: string): ChannelMessage {
  const kind = messageKind(message);
  return {
    id: message.id,
    sender: message.self ? 'Bạn' : message.fromName || partnerName,
    text: messageBody(message) || 'Tin nhắn không có nội dung văn bản',
    timestamp: String(message.createdTime),
    self: message.self,
    ...(kind ? { kind } : {}),
  };
}

// Adapts the Messenger store to the generic inbox contract. Polling is driven by setActive (channel visible).
export function useMessengerController(): ChannelController {
  const store = useMessenger();
  const me = usePersonalMessenger();
  useMessagingChanges();
  const [acked, setAcked] = useState(() => {
    try {
      return parseReadReceipts(localStorage.getItem(ACK_KEY));
    } catch {
      return {};
    }
  });
  const ack = (accountId: string, sigs: string[]) => {
    if (!sigs.length) return;
    setAcked((prev) => {
      const merged = new Set([...(prev[accountId] ?? []), ...sigs]);
      const next = { ...prev, [accountId]: [...merged].slice(-200) };
      try {
        localStorage.setItem(ACK_KEY, JSON.stringify(next));
      } catch {
        /* storage full: counters just come back */
      }
      return next;
    });
  };
  const ackIndex = useMemo(() => new Map(Object.entries(acked).map(([id, values]) => [id, new Set(values)])), [acked]);
  const isAcked = (accountId: string, sig: string) => ackIndex.get(accountId)?.has(sig) ?? false;
  // Each signed-in personal account is its own inbox account; its labels, pins, notes and wallpaper live under its own owner key.
  // The inbox account is named by the Facebook id once known (the slot until then); the API is always called with the slot.
  const personalEntries = useMemo(
    () =>
      me.slots
        .filter((slot) => slot.connected)
        .map((slot) => {
          const cached = me.lists[slot.slot];
          // A slot can be reused after another login. Never show the previous account's threads.
          const list = cached && (!slot.id || !cached.account.id || slot.id === cached.account.id) ? cached : null;
          const account = list?.account ?? {
            ...(slot.id && { id: slot.id }),
            name: slot.name,
            hasAvatar: !!slot.avatar,
            avatar: slot.avatar,
          };
          return {
            slot: slot.slot,
            key: account.id || slot.id || slot.slot,
            account,
            threads: list?.threads ?? [],
            loaded: !!list,
            seen: list?.seen ?? 0,
          };
        }),
    [me.slots, me.lists],
  );
  type PersonalEntry = (typeof personalEntries)[number];
  const ownerOf = (entry: PersonalEntry) =>
    personalOwnerFor(entry.account.id, entry.slot) ?? personalAccountId(entry.key);
  const entryFor = (accountId: string | null) =>
    personalEntries.find((entry) => personalAccountId(entry.key) === accountId);
  const personalByAccount = (accountId: string | null) =>
    personalEntries.filter((entry) => accountId === null || personalAccountId(entry.key) === accountId);
  const chatOf = (slot: string) => (me.chat?.slot === slot ? me.chat : null);
  const hasPersonal = personalEntries.length > 0;
  const {
    accounts,
    conversations,
    messages,
    invalid,
    error,
    connecting,
    loadingMessages,
    openConversationId,
    selectedAccountId,
  } = store;
  const threads = useMemo<ChannelThread[]>(
    () =>
      accounts.flatMap((account) =>
        (conversations[account.id] ?? []).map((conversation) => ({
          id: conversation.id,
          accountId: account.id,
          name: conversation.participantName || 'Khách Messenger',
          preview: previewText(conversation.snippet, conversation.unreadCount),
          timestamp: conversation.updatedTime,
          unread:
            (conversation.unreadCount ?? 0) > 0 &&
            !(conversation.id === openConversationId && account.id === selectedAccountId) &&
            !isAcked(account.id, pageSig(conversation)),
        })),
      ),
    [accounts, conversations, openConversationId, selectedAccountId, acked],
  );
  // Facebook only says "2 giờ" (or a date); pin each thread's time to when its preview last changed so it does not creep forward on every refresh.
  // The pinned times are kept on this device so the order survives a restart. A chat whose list row shows no readable time is treated as old
  // until its preview changes.
  const stamps = useRef<Map<string, { sig: string; ts: number }>>(new Map(Object.entries(loadStamps())));
  const latest = useRef(new Map<string, LastMessage>());
  function threadTimestamp(thread: PersonalEntry['threads'][number], known: boolean, seen: number) {
    if (thread.hasTime !== false) return seen - thread.ageSeconds * 1000;
    return known ? seen : 0;
  }
  function threadProfile(thread: PersonalEntry['threads'][number]) {
    return {
      ...(thread.group ? { group: true } : {}),
      ...(thread.group && thread.members ? { members: thread.members } : {}),
      ...(thread.avatar ? { avatar: thread.avatar } : {}),
    };
  }
  const personalThreads = useMemo<ChannelThread[]>(() => {
    let changed = false;
    const list = personalEntries.flatMap((entry) => {
      const owner = ownerOf(entry),
        chat = chatOf(entry.slot),
        accountId = personalAccountId(entry.key);
      return entry.threads.map((thread) => {
        // Partial local history cannot establish a Messenger message request.
        const key = messageKey(owner, thread.id);
        const last = personalPreview(thread, chat, latest.current.get(key));
        if (last) latest.current.set(key, last);
        else latest.current.delete(key);
        const sig = personalSig(thread),
          known = stamps.current.get(key);
        let ts = known?.ts ?? 0;
        if (!known || known.sig !== sig) {
          ts = threadTimestamp(thread, known?.ts != null, entry.seen);
          stamps.current.set(key, { sig, ts });
          changed = true;
        }
        return {
          id: thread.id,
          accountId,
          localAccount: owner,
          facebookProfile: thread.profile,
          ...threadProfile(thread),
          name: thread.name,

          preview: last?.preview ?? thread.preview,
          timestamp: last?.timestamp ?? ts,
          stranger: thread.firstRequest === true && thread.replied !== true,
          unread: thread.unread && !isAcked(owner, personalSig(thread)),
          // Messenger lists a tag as the plain name inside the preview: the only signal available.
          ...(thread.group &&
          thread.unread &&
          !isAcked(owner, personalSig(thread)) &&
          mentionsAccount(last?.preview ?? thread.preview, entry.account.name, true)
            ? { mentioned: true }
            : {}),
        };
      });
    });
    if (changed) saveStamps(stamps.current);
    return list;
  }, [personalEntries, me.chat, acked]);
  const participantNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const [page, list] of Object.entries(conversations)) {
      for (const conversation of list) names.set(messageKey(page, conversation.id), conversation.participantName ?? '');
    }
    return names;
  }, [conversations]);
  function appendOutgoing(out: Record<string, ChannelMessage[]>) {
    const pending = me.outgoing;
    const pendingEntry = pending && personalEntries.find((entry) => entry.slot === pending.slot);
    if (pending && pendingEntry) {
      out[messageKey(personalAccountId(pendingEntry.key), pending.id)]?.push({
        id: `local-${pending.at}`,
        sender: 'Bạn',
        self: true,
        text: pending.text,
        timestamp: String(pending.at),
        delivery: pending.failed ? 'failed' : 'sending',
      });
    }
  }
  function appendPageMessages(out: Record<string, ChannelMessage[]>) {
    for (const [key, list] of Object.entries(messages)) {
      const [pageId, conversationId] = key.split('|') as [string, string];
      const name = participantNames.get(messageKey(pageId, conversationId)) ?? '';
      out[messageKey(pageId, conversationId)] = list.map((message) => toChannelMessage(message, name));
    }
  }
  const mapped = useMemo(() => {
    const out: Record<string, ChannelMessage[]> = {};
    for (const entry of personalEntries) {
      const accountId = personalAccountId(entry.key),
        chat = chatOf(entry.slot);
      for (const thread of entry.threads) {
        const open = chat?.thread.id === thread.id && chat.messages.length ? chat.messages : [];
        // Saved history is the base; the open chat's live read is laid over it.
        const saved = me.history[historyKey(entry.slot, thread.id)] ?? [];
        const live = saved.length || open.length ? mergeHistory(saved, open) : null;
        const rows: ChannelMessage[] = (out[messageKey(accountId, thread.id)] = live
          ? live.map((message, index) => ({
              id: `${thread.id}-${index}`,
              senderId: message.senderId,
              reactionToken: message.reactionToken,
              replyToken: message.replyToken,
              reactionIcons: message.reactionIcons,
              sender: message.self ? 'Bạn' : message.sender,
              sticker: !!message.image && message.text === '[Nhãn dán]',
              text:
                (message.image && (/^Có một /.test(message.text) || message.text === '[Nhãn dán]')) ||
                fileFromText(message.text)
                  ? ''
                  : message.text,
              timestamp: String(message.at),
              self: message.self,
              ...(message.image ? { image: message.image, kind: 'image' as const } : {}),
              ...fileFields(message.text),
            }))
          : []);
        const update = pendingSelfUpdate(thread, chat);
        if (
          update &&
          !(
            me.outgoing?.slot === entry.slot &&
            me.outgoing.id === thread.id &&
            me.outgoing.text.startsWith(update.text)
          )
        ) {
          rows.push({
            id: `preview-${thread.id}-${update.at}`,
            sender: 'Bạn',
            self: true,
            text: update.text,
            timestamp: String(update.at),
            delivery: 'preview',
          });
        }
      }
    }
    appendOutgoing(out);
    appendPageMessages(out);
    return out;
  }, [messages, participantNames, personalEntries, me.chat, me.outgoing, me.history]);
  const open = selectedAccountId && openConversationId ? messages[`${selectedAccountId}|${openConversationId}`] : null;
  const replyState = replyWindow(open ?? [], Date.now());
  const expired = !replyState.open;
  const baseCanSend = accounts.length > 0 && !expired && !(selectedAccountId && invalid[selectedAccountId]);
  const anyInvalid = accounts.some((account) => invalid[account.id]);
  function loadingThread() {
    const personal = me.loading && personalEntries.find((entry) => entry.slot === me.loading?.slot);
    if (personal && me.loading) return messageKey(personalAccountId(personal.key), me.loading.id);
    return loadingMessages && selectedAccountId && openConversationId
      ? messageKey(selectedAccountId, openConversationId)
      : null;
  }
  function acknowledgePersonal(accountId: string | null, threadId?: string | null) {
    for (const entry of personalByAccount(accountId))
      ack(
        ownerOf(entry),
        entry.threads.filter((thread) => thread.unread && (!threadId || thread.id === threadId)).map(personalSig),
      );
  }
  function acknowledgePages(accountId: string | null, threadId?: string | null) {
    for (const account of accounts)
      if (accountId === null || accountId === account.id)
        ack(
          account.id,
          (conversations[account.id] ?? [])
            .filter(
              (conversation) => (conversation.unreadCount ?? 0) > 0 && (!threadId || conversation.id === threadId),
            )
            .map(pageSig),
        );
  }
  function connectionStatus(): ChannelController['status'] {
    if (connecting) return 'connecting';
    if (!accounts.length && hasPersonal) return 'connected';
    if ((!accounts.length && error) || anyInvalid || (error && !Object.keys(conversations).length)) return 'error';
    return accounts.length ? 'connected' : 'disconnected';
  }
  return {
    strangerTab: true,
    channel: 'messenger',
    label: 'Messenger',
    status: connectionStatus(),
    error: anyInvalid && !error ? 'Token fanpage không còn hiệu lực. Hãy kết nối lại fanpage.' : (error ?? me.error),
    accounts: [
      ...accounts.map((account) => ({
        id: account.id,
        name: account.name,
        connected: !invalid[account.id],
        unread: (conversations[account.id] ?? [])
          .filter((conversation) => !isAcked(account.id, pageSig(conversation)))
          .reduce((count, conversation) => count + Math.max(conversation.unreadCount ?? 0, 0), 0),
      })),
      ...personalEntries.map((entry) => ({
        id: personalAccountId(entry.key),
        backgroundId: personalOwnerFor(entry.account.id, entry.slot),
        unread: entry.threads.filter((thread) => thread.unread && !isAcked(ownerOf(entry), personalSig(thread))).length,
        name: entry.account.name || 'Messenger cá nhân',
        ...(entry.account.avatar ? { avatar: entry.account.avatar } : {}),
        connected: true,
        listState: me.listStates[entry.slot] === 'error' ? 'error' : entry.loaded ? 'ready' : 'loading',
      })),
    ],
    threads: [...threads, ...personalThreads],
    messages: mapped,
    loadingThread: loadingThread(),
    isLoadingThread: (accountId, threadId) => {
      const entry = isPersonalAccountId(accountId) ? entryFor(accountId) : null;
      if (!entry) return loadingMessages && accountId === selectedAccountId && threadId === openConversationId;
      const key = historyKey(entry.slot, threadId);
      return (me.loading?.slot === entry.slot && me.loading.id === threadId) || me.historyState[key] !== 'done';
    },
    fileDownload: (accountId, threadId, message) =>
      isPersonalAccountId(accountId) && message.files?.[0] && message.reactionToken && !message.delivery
        ? () => downloadMessengerFile(accountId, threadId, message.reactionToken!, message.files![0]!)
        : null,
    // Unsending drives the personal account's Messenger page; the Page API cannot unsend.
    recall: {
      canRecall: (accountId) => isPersonalAccountId(accountId),
      note: 'Tin sẽ được thu hồi với mọi người trên Messenger.',
      run: async (accountId, threadId, message) => {
        if (!isPersonalAccountId(accountId) || !message.reactionToken) return UNSEND_ERRORS['no-chat'];
        const result = await unsendMessengerMessage(accountId, threadId, message.reactionToken);
        return result === 'ok' ? null : UNSEND_ERRORS[result];
      },
    },
    canSendTo: (accountId) =>
      isPersonalAccountId(accountId)
        ? !!entryFor(accountId) && messagingEnabled(entryFor(accountId)!.slot)
        : baseCanSend,
    restoreForm: (accountId) => {
      const entry = isPersonalAccountId(accountId) ? entryFor(accountId) : null;
      return entry ? <MessengerPinForm slot={entry.slot} /> : null;
    },
    canSend: baseCanSend,
    canSendThread: (accountId, threadId) =>
      (isPersonalAccountId(accountId) && !!entryFor(accountId) && messagingEnabled(entryFor(accountId)!.slot)) ||
      (!isPersonalAccountId(accountId) &&
        !invalid[accountId] &&
        replyWindow(messages[accountId + '|' + threadId] ?? [], Date.now()).open),
    composeHint: expired
      ? 'Đã quá 24 giờ kể từ tin nhắn cuối của khách: Meta không cho phép trả lời. Chỉ xem được.'
      : `Chỉ trả lời được trong 24 giờ kể từ tin nhắn cuối của khách.`,
    refresh: () => Promise.all([refreshAllConversations({ manual: true }), me.refresh()]).then(() => {}),
    openThread: (accountId, threadId) => {
      if (isPersonalAccountId(accountId)) {
        const entry = entryFor(accountId);
        const thread = entry?.threads.find((thread) => thread.id === threadId);
        if (entry && thread) ack(ownerOf(entry), [personalSig(thread)]);
        if (!entry) return Promise.resolve();
        void me.loadHistory(entry.slot, threadId);
        return me.open(entry.slot, threadId);
      }
      const conversation = conversations[accountId]?.find((conversation) => conversation.id === threadId);
      if (conversation) ack(accountId, [pageSig(conversation)]);
      return openMessengerConversation(threadId, accountId);
    },
    markSeen: (accountId, threadId) => {
      acknowledgePersonal(accountId, threadId);
      acknowledgePages(accountId, threadId);
    },
    send: (accountId, threadId, text, _html, typing, replyTo) => {
      if (isPersonalAccountId(accountId)) {
        const entry = entryFor(accountId);
        return entry && messagingEnabled(entry.slot)
          ? me.send(entry.slot, threadId, text, typing, replyTo)
          : Promise.resolve(false);
      }
      const conversation = conversations[accountId]?.find((conversation) => conversation.id === threadId);
      return conversation ? sendMessengerText(conversation, text, accountId) : Promise.resolve(false);
    },
    sendFile: (accountId, threadId, file) =>
      entryFor(accountId) && messagingEnabled(entryFor(accountId)!.slot)
        ? me.sendFile(entryFor(accountId)!.slot, threadId, file)
        : Promise.resolve(false),
    removeAccount: async (accountId) => {
      if (isPersonalAccountId(accountId)) return;
      const name = accounts.find((account) => account.id === accountId)?.name || accountId;
      if (await confirmDialog(`Xóa trang Messenger "${name}" khỏi Lumina? Token đã lưu sẽ bị xóa.`))
        await forgetMessengerPage(accountId);
    },
    setActive: setMessengerActive,
    setBackground: setMessengerBackground,
    ConnectForm: MessengerConnectForm,
  };
}
