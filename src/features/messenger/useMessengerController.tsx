import { pendingSelfUpdate, personalPreview, type LastMessage } from '@/features/messenger/personalPreview';
import { parseReadReceipts } from '@/features/messenger/readReceipts';
import { useMemo, useRef, useState } from 'react';
import type { ChannelController, ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { messageKey } from '@/features/inbox/channel';
import { messageBody, messageKind, previewText, replyWindow } from '@/features/messenger/helpers.mjs';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { usePersonalMessenger } from '@/features/messenger/usePersonalMessenger';
import { forgetMessengerPage, openMessengerConversation, refreshAllConversations, sendMessengerText, setMessengerActive, useMessenger, type MessengerMessage } from '@/features/messenger/Messenger';

const PERSONAL_ID = 'personal';
const STAMP_KEY = 'messenger-personal-stamps';
function loadStamps(): Record<string, { sig: string; ts: number }> { try { const value = JSON.parse(localStorage.getItem(STAMP_KEY) ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } }
function saveStamps(map: Map<string, { sig: string; ts: number }>) { try { localStorage.setItem(STAMP_KEY, JSON.stringify(Object.fromEntries([...map].slice(-300)))); } catch { /* Storage is optional. */ } }
const ACK_KEY = 'messenger-unread-acked'; // per account: signatures of unread conversations the user already looked at
const personalSig = (t: { id: string; preview: string }) => `${t.id}|${t.preview}`;
const pageSig = (c: { id: string; updatedTime: number }) => `${c.id}|${c.updatedTime}`;
function toChannelMessage(m: MessengerMessage, partnerName: string): ChannelMessage {
  const kind = messageKind(m);
  return { id: m.id, sender: m.self ? 'Bạn' : m.fromName || partnerName, text: messageBody(m) || 'Tin nhắn không có nội dung văn bản', timestamp: String(m.createdTime), self: m.self, ...(kind ? { kind } : {}) };
}

// Adapts the Messenger store to the generic inbox contract. Polling is driven by setActive (channel visible).
export function useMessengerController(): ChannelController {
  const store = useMessenger();
  const me = usePersonalMessenger();
  const [acked, setAcked] = useState(() => {
    try { return parseReadReceipts(localStorage.getItem(ACK_KEY)); }
    catch { return {}; }
  });
  const ack = (accountId: string, sigs: string[]) => { if (!sigs.length) return; setAcked((prev) => { const merged = new Set([...(prev[accountId] ?? []), ...sigs]); const next = { ...prev, [accountId]: [...merged].slice(-200) }; try { localStorage.setItem(ACK_KEY, JSON.stringify(next)); } catch { /* storage full: counters just come back */ } return next; }); };
  const ackIndex = useMemo(() => new Map(Object.entries(acked).map(([id, values]) => [id, new Set(values)])), [acked]);
  const isAcked = (accountId: string, sig: string) => ackIndex.get(accountId)?.has(sig) ?? false;
  const personal = me.threads;
  const personalOwner = me.account.id ? 'messenger:personal:' + me.account.id : PERSONAL_ID;
  const { accounts, conversations, messages, invalid, error, connecting, loadingMessages, openConversationId, selectedAccountId } = store;
  const threads = useMemo<ChannelThread[]>(() => accounts.flatMap((account) => (conversations[account.id] ?? []).map((c) => ({ id: c.id, accountId: account.id, name: c.participantName || 'Khách Messenger', preview: previewText(c.snippet, c.unreadCount), timestamp: c.updatedTime, unread: (c.unreadCount ?? 0) > 0 && !(c.id === openConversationId && account.id === selectedAccountId) && !isAcked(account.id, pageSig(c)) }))), [accounts, conversations, openConversationId, selectedAccountId, acked]);
  // Facebook only says "2 giờ" (or a date); pin each thread's time to when its preview last changed so it does not creep forward on every refresh.
  // The pinned times are kept on this device so the order survives a restart. A chat whose list row shows no readable time is treated as old
  // until its preview changes.
  const stamps = useRef<Map<string, { sig: string; ts: number }>>(new Map(Object.entries(loadStamps())));
  const latest = useRef(new Map<string, LastMessage>());
  const personalThreads = useMemo<ChannelThread[]>(() => {
    let changed = false;
    const list = personal.map((t) => {
      // Partial local history cannot establish a Messenger message request.
      const key = messageKey(personalOwner, t.id);
      const last = personalPreview(t, me.chat, latest.current.get(key));
      if (last) latest.current.set(key, last);
      else latest.current.delete(key);
      const sig = personalSig(t), known = stamps.current.get(key);
      let ts = known?.ts ?? 0;
      if (!known || known.sig !== sig) {
        ts = t.hasTime === false ? (known ? me.seen : 0) : me.seen - t.ageSeconds * 1000;
        stamps.current.set(key, { sig, ts });
        changed = true;
      }
      return { id: t.id, accountId: PERSONAL_ID, localAccount: personalOwner, facebookProfile: t.profile, name: t.name, ...(t.avatar ? { avatar: t.avatar } : {}), preview: last?.preview ?? t.preview, timestamp: last?.timestamp ?? ts, stranger: t.firstRequest === true && t.replied !== true, unread: t.unread && !isAcked(personalOwner, personalSig(t)) };
    });
    if (changed) saveStamps(stamps.current);
    return list;
  }, [personal, me.seen, me.chat, personalOwner, acked]);
  const participantNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const [page, list] of Object.entries(conversations)) {
      for (const c of list) names.set(messageKey(page, c.id), c.participantName ?? '');
    }
    return names;
  }, [conversations]);
  const mapped = useMemo(() => {
    const out: Record<string, ChannelMessage[]> = {};
    for (const t of personal) {
      const live = me.chat?.thread.id === t.id && me.chat.messages.length ? me.chat.messages : null;
      out[messageKey(PERSONAL_ID, t.id)] = live
        ? live.map((m, i) => ({ id: `${t.id}-${i}`, senderId: m.senderId, reactionToken: m.reactionToken, reactionIcons: m.reactionIcons, sender: m.self ? 'Bạn' : m.sender, sticker: !!m.image && m.text === '[Nhãn dán]', text: m.image && (/^Có một /.test(m.text) || m.text === '[Nhãn dán]') ? '' : m.text, timestamp: String(m.at), self: m.self, ...(m.image ? { image: m.image, kind: 'image' as const } : {}) }))
        : [];
      const update = pendingSelfUpdate(t, me.chat);
      if (update && !(me.outgoing?.id === t.id && me.outgoing.text.startsWith(update.text))) {
        out[messageKey(PERSONAL_ID, t.id)]!.push({
          id: `preview-${t.id}-${update.at}`, sender: 'Bạn', self: true,
          text: update.text, timestamp: String(update.at), delivery: 'preview',
        });
      }
    }
    const pending = me.outgoing;
    if (pending) {
      out[messageKey(PERSONAL_ID, pending.id)]?.push({
        id: `local-${pending.at}`, sender: 'Bạn', self: true, text: pending.text,
        timestamp: String(pending.at), delivery: pending.failed ? 'failed' : 'sending',
      });
    }
    for (const [key, list] of Object.entries(messages)) {
      const [pageId, conversationId] = key.split('|') as [string, string];
      const name = participantNames.get(messageKey(pageId, conversationId)) ?? '';
      out[messageKey(pageId, conversationId)] = list.map((m) => toChannelMessage(m, name));
    }
    return out;
  }, [messages, participantNames, personal, me.chat, me.outgoing]);
  const open = selectedAccountId && openConversationId ? messages[`${selectedAccountId}|${openConversationId}`] : undefined;
  const replyState = replyWindow(open ?? [], Date.now());
  const expired = !replyState.open;
  const baseCanSend = accounts.length > 0 && !expired && !(selectedAccountId && invalid[selectedAccountId]);
  const anyInvalid = accounts.some((a) => invalid[a.id]);
  return {
    strangerTab: true,
    channel: 'messenger', label: 'Messenger',
    status: connecting ? 'connecting' : personal.length && !accounts.length ? 'connected' : error && !accounts.length ? 'error' : anyInvalid || (error && Object.keys(conversations).length === 0) ? 'error' : accounts.length ? 'connected' : 'disconnected',
    error: anyInvalid && !error ? 'Token fanpage không còn hiệu lực. Hãy kết nối lại fanpage.' : error ?? me.error,
    accounts: [...accounts.map((a) => ({ id: a.id, name: a.name, connected: !invalid[a.id], unread: (conversations[a.id] ?? []).filter((c) => !isAcked(a.id, pageSig(c))).reduce((n, c) => n + Math.max(c.unreadCount ?? 0, 0), 0) })), ...(personal.length ? [{ id: PERSONAL_ID, backgroundId: me.account.id ? 'messenger:personal:' + me.account.id : undefined, unread: personal.filter((t) => t.unread && !isAcked(personalOwner, personalSig(t))).length, name: me.account.name || 'Messenger cá nhân', ...(me.account.avatar ? { avatar: me.account.avatar } : {}), connected: true }] : [])],
    threads: [...threads, ...personalThreads], messages: mapped,
    loadingThread: me.loadingId ? messageKey(PERSONAL_ID, me.loadingId) : loadingMessages && selectedAccountId && openConversationId ? messageKey(selectedAccountId, openConversationId) : null,
    call: { canCall: (accountId) => accountId === PERSONAL_ID, start: (accountId, threadId, kind) => accountId === PERSONAL_ID ? me.call(threadId, kind) : Promise.resolve(false) },
    canSendTo: (accountId) => accountId === PERSONAL_ID ? true : baseCanSend,
    canSend: baseCanSend,
    canSendThread: (accountId, threadId) => accountId === PERSONAL_ID ||
      (!invalid[accountId] && replyWindow(messages[accountId + '|' + threadId] ?? [], Date.now()).open),
    composeHint: expired ? 'Đã quá 24 giờ kể từ tin nhắn cuối của khách: Meta không cho phép trả lời. Chỉ xem được.' : `Chỉ trả lời được trong 24 giờ kể từ tin nhắn cuối của khách.`,
    refresh: () => Promise.all([refreshAllConversations({ manual: true }), me.refresh()]).then(() => undefined),
    openThread: (accountId, threadId) => {
      if (accountId === PERSONAL_ID) { const t = personal.find((x) => x.id === threadId); if (t) ack(personalOwner, [personalSig(t)]); return me.open(threadId); }
      const c = conversations[accountId]?.find((x) => x.id === threadId);
      if (c) ack(accountId, [pageSig(c)]);
      return openMessengerConversation(threadId, accountId);
    },
    markSeen: (accountId, threadId) => {
      if (accountId === null || accountId === PERSONAL_ID) ack(personalOwner, personal.filter((t) => t.unread && (!threadId || t.id === threadId)).map(personalSig));
      for (const a of accounts) if (accountId === null || accountId === a.id) ack(a.id, (conversations[a.id] ?? []).filter((c) => (c.unreadCount ?? 0) > 0 && (!threadId || c.id === threadId)).map(pageSig));
    },
    send: (accountId, threadId, text, _html, typing) => {
      if (accountId === PERSONAL_ID) return me.send(threadId, text, typing);
      const conversation = conversations[accountId]?.find((c) => c.id === threadId);
      return conversation ? sendMessengerText(conversation, text, accountId) : Promise.resolve(false);
    },
    sendFile: (accountId, threadId, file) => accountId === PERSONAL_ID ? me.sendFile(threadId, file) : Promise.resolve(false),
    removeAccount: async (accountId) => {
      if (accountId === PERSONAL_ID) return;
      const name = accounts.find((a) => a.id === accountId)?.name || accountId;
      if (window.confirm(`Xóa trang Messenger "${name}" khỏi Lumina? Token đã lưu sẽ bị xóa.`)) await forgetMessengerPage(accountId);
    },
    setActive: setMessengerActive,
    ConnectForm: MessengerConnectForm,
  };
}
