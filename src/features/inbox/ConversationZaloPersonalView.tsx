import { invoke as zaloInvoke } from '@/features/zalo/transport';
import { inboxSources, registerSources } from '@/features/inbox/ai-sources';
import { AccountPicker } from '@/features/inbox/AccountPicker';
import { LabelShortcuts, ThreadFilters, type ListFilters } from '@/features/inbox/ThreadFilters';
import { markListRead, updatePref, useActiveThread, useThreadPreferences } from '@/features/inbox/thread-preferences';
import { ChatName, ThreadMeta, chatScope, chatAccount, nicknameOf } from '@/features/inbox/ChatOrganizer';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { useChatReply } from '@/features/inbox/useChatReply';
import { MessageFolders, type MessageFolder } from '@/features/inbox/MessageFolders';
import { firstRanked, lastOwn, pinnedFirst } from '@/features/inbox/inbox-index';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { messageStatus } from '@/features/inbox/message-status.mjs';
import { deliveryVersion, readDelivery, subscribeDelivery } from '@/features/zalo/delivery-status.mjs';
import { Icon } from '@/components/Icon';
import { ConversationAssets, type ChatAttachment } from '@/features/inbox/ConversationAssets';
import { ZaloMessageBody } from '@/features/inbox/ZaloMessageBody';
import { messageCopy, saveImage } from '@/features/inbox/clipboard';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { ConversationEmpty } from '@/features/inbox/ConversationEmpty';
import { ConversationTools } from '@/features/inbox/ConversationTools';
import { ConversationSidebarRight } from '@/features/inbox/ConversationSidebarRight';
import { timeLabel } from '@/features/inbox/chat-time';
import { CHAT_ACCEPT, FILE_DROP_HINT, FILE_TYPES_HINT, inspectFile, planFiles, skippedNote } from '@/features/inbox/chat-file';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { openPopupChat } from '@/features/inbox/popup-chats';
import { ChannelInbox } from '@/features/inbox/ChannelInbox';
import { MailFolders } from '@/features/mail/MailFolders';
import { UnifiedSearch } from '@/features/inbox/UnifiedSearch';
import { setInboxActiveChannel } from '@/features/inbox/popup-chats';
import { openZaloForCall } from '@/features/inbox/zalo-call';
import { fold, rankResults, type SearchResult } from '@/features/inbox/search-text';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ChannelController } from '@/features/inbox/channel';
import { useChannelEventFeed } from '@/features/inbox/useChannelEventFeed';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import { ConversationChatHeader } from '@/features/inbox/ChatHeaderTools';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { NavBadge } from '@/features/inbox/NavBadge';
import { ThreadMenu, ThreadMoreButton, useThreadMenu } from '@/features/inbox/ThreadMenu';
import { compareThreads, isHiddenThread, isUnreadThread, threadPrefId } from '@/features/inbox/channel';
import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { ExternalChatPanel, type ExternalCurrent } from '@/features/inbox/ExternalChatPanel';
import { useMessengerController } from '@/features/messenger/useMessengerController';
import { useLinkedInController } from '@/features/linkedin/useLinkedInController';
import { useMailController } from '@/features/mail/useMailController';
import { ConversationLabels, LabelChip } from '@/features/inbox/ConversationLabels';
import { labelsOf, toggleLabel, toggleLabelPin, useLabels } from '@/features/inbox/labels';
import { BulkBar } from '@/features/inbox/BulkBar';

export type ZaloChatMessage = { senderId?: string; threadId: string; group: boolean; id: string; sender: string; text: string; timestamp: string; self: boolean; accountId?: string; unsupported?: boolean; quotable?: boolean; replyTo?: { sender: string; text: string } | null; kind?: 'file' | 'image' };
type ThreadRef = Pick<ZaloChatMessage, 'threadId' | 'group'>;
type Thread = ThreadRef & { name: string; avatar?: string; last?: ZaloChatMessage; replied?: boolean; accountId?: string };
// Per-conversation view settings kept on this device only (nothing is sent to the provider).
type Channel = 'all' | 'zalo' | 'messenger' | 'mail' | 'linkedin';
const CHANNEL_NAMES: Record<Channel, string> = { all: 'Tất cả', zalo: 'Zalo', messenger: 'Messenger', mail: 'Mail', linkedin: 'LinkedIn' };
type Props = { accountAvatars: Record<string, string>; friends: string[] | null; otherAccounts: Record<string, { name: string | null; groups: { id: string; name: string | null }[]; messages: ZaloChatMessage[] }>; onLoadAllAccounts: () => void; accounts: { id: string; name: string | null; connected: boolean }[]; selectedAccount: string | null; onSwitchAccount: (id: string) => void; onAddAccount: () => void; attachments: Record<string, ChatAttachment>; onDownloadAttachment: (thread: ThreadRef, messageId: string) => Promise<void>; onLoadVideo: (thread: ThreadRef, messageId: string) => Promise<string>; verifiedGroups: string[]; verifiedDirect: string[]; directVerification: Record<string, string>; onVerifyDirect: (threadId: string) => Promise<void>; cacheStatus: 'loading' | 'ready' | 'none' | 'error'; groups: { id: string; name: string | null }[]; groupSync: 'idle' | 'loading' | 'partial' | 'empty' | 'ready' | 'error'; groupSyncError: string | null; onRefreshGroups: () => Promise<void>; history: Record<string, 'loading' | 'partial' | 'error'>; onLoadHistory: (threadId: string) => Promise<void>; onSelectThread: (thread: ThreadRef) => void; onOpenSettings: () => void; accountName: string | null; accountAvatar: string | null; threadProfiles: Record<string, { gender?: 'male' | 'female'; name?: string; image?: string }>; status: string; messages: ZaloChatMessage[]; sessionWarning: string | null; notice: string | null; error: string | null; sending: boolean; onSend: (thread: ThreadRef, text: string, quoteId?: string, replyTo?: { sender: string; text: string }) => Promise<boolean>; onSendFile: (thread: ThreadRef, file: File, width?: number, height?: number) => Promise<boolean> };
const keyOf = (m: ZaloChatMessage) => `${m.accountId ? `${m.accountId}:` : ''}${m.group ? 'group' : 'user'}:${m.threadId}`;
function directVerificationMessage(code: string | undefined) {
  switch (code) {
    case 'DIRECT_BLOCKED': return 'Zalo báo liên hệ đang bị chặn.';
    case 'DIRECT_UNAVAILABLE': return 'Zalo báo liên hệ không khả dụng.';
    case 'DIRECT_INCOMPLETE': return 'Zalo chưa trả profile đầy đủ để xác minh. Hãy thử lại sau.';
    case 'DIRECT_IDENTITY': return 'Zalo chưa trả profile khớp với hội thoại.';
    case 'DIRECT_FORMAT': return 'Zalo trả profile chưa đúng định dạng.';
    case 'DIRECT_TIMEOUT': return 'Zalo phản hồi xác minh quá chậm.';
    case 'DIRECT_SESSION': return 'Phiên Zalo đã thay đổi; hãy kết nối lại.';
    case 'DIRECT_LOCAL': return 'Không thể xác minh hội thoại từ dữ liệu cục bộ hoặc phiên hiện tại.';
    default: return 'Không tải được profile từ Zalo. Kiểm tra kết nối.';
  }
}
function threadName(m: ZaloChatMessage) { return m.group ? `Nhóm ${m.threadId}` : m.self ? `Hội thoại ${m.threadId}` : m.sender || `Hội thoại ${m.threadId}`; }

// Keep the event feed alive across workspace navigation without rendering a hidden conversation.
export function ConversationZaloPersonalView({ visible = true, ...props }: Props & { visible?: boolean }) {
  const { messages, selectedAccount } = props;
  const messenger = useMessengerController();
  const mail = useMailController();
  const linkedin = useLinkedInController();
  useLayoutEffect(() => registerSources(() => inboxSources(props, [messenger, linkedin, mail])),
    [messages, selectedAccount, props.accounts, props.groups, props.threadProfiles, props.friends, props.attachments, props.status, props.verifiedDirect, props.verifiedGroups, props.onSend,
      messenger.accounts, messenger.threads, messenger.messages, linkedin.accounts, linkedin.threads, linkedin.messages, mail.accounts, mail.threads, mail.messages]);
  useChannelEventFeed({ messenger, mail, linkedin }, { messages, accountId: selectedAccount ?? null, threadName });
  return visible ? <ConversationTools><InboxContent {...props} messenger={messenger} mail={mail} linkedin={linkedin} /></ConversationTools> : null;
}

type Controllers = Record<'messenger' | 'mail' | 'linkedin', ChannelController>;
function InboxContent({ messenger, mail, linkedin, accountAvatar, accountAvatars, friends, otherAccounts, onLoadAllAccounts, accounts, selectedAccount, onSwitchAccount, onAddAccount, attachments, onDownloadAttachment, onLoadVideo, verifiedGroups, verifiedDirect, directVerification, onVerifyDirect, cacheStatus, groups, groupSync, groupSyncError, onRefreshGroups, history, onLoadHistory, onSelectThread, onOpenSettings, threadProfiles, status, messages, sessionWarning, notice, error, sending, onSend, onSendFile }: Props & Controllers) {
  const [selected, setSelected] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const [channel, setChannel] = useState<Channel>('zalo');
  const [viewAll, setViewAll] = useState(false);
  const prefs = useThreadPreferences();
  const [unread, setUnread] = useState(false);
  const labelState = useLabels();
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [labelManager, setLabelManager] = useState(false);
  const activeLabels = useMemo(() => new Set(labelState.labels.filter(l => selectedLabels.includes(l.id)).map(l => l.id)), [selectedLabels, labelState.labels]);
  const matchesLabel = useMemo(() => (id: string) => !activeLabels.size ||
    !!labelState.assigned[id]?.some(label => activeLabels.has(label)), [activeLabels, labelState.assigned]);
  const menu = useThreadMenu();
  const [tab, setTab] = useState<MessageFolder>('messages');
  const showAll = channel === 'all' || (channel === 'zalo' && viewAll);
  const supported = channel === 'zalo' || channel === 'all';
  const chatUnread = useMemo(() => {
    const counts = new Map<string, number>();
    for (const controller of [messenger, linkedin]) {
      for (const thread of controller.threads) {
        const pref = prefs[threadPrefId(thread)];
        if (!isUnreadThread(thread, pref) || isHiddenThread(pref, thread.timestamp)) continue;
        const key = controller.channel + ':' + thread.accountId;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        counts.set(controller.channel, (counts.get(controller.channel) ?? 0) + 1);
      }
    }
    return counts;
  }, [messenger.threads, linkedin.threads, prefs]);
  const externalUnread = (id: 'messenger' | 'mail' | 'linkedin') => id === 'mail'
    ? mail.accounts.reduce((n, a) => n + (a.unread ?? 0), 0) : chatUnread.get(id) ?? 0;
  const zaloUnread = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [id, pref] of Object.entries(prefs)) {
      if (!pref.unread || !/^[^|]+\|(user|group):/.test(id)) continue;
      const owner = id.split('|', 1)[0]!;
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    return counts;
  }, [prefs]);
  const zaloTotal = accounts.reduce((n, a) => n + (zaloUnread.get(a.id) ?? 0), 0);
  const totalUnread = zaloTotal + externalUnread('messenger') + externalUnread('mail') + externalUnread('linkedin');
  const external = channel === 'messenger' ? messenger : channel === 'mail' ? mail : channel === 'linkedin' ? linkedin : null;
  const [focus, setFocus] = useState<{ channel: 'messenger' | 'mail' | 'linkedin'; accountId: string; threadId: string; nonce: number } | null>(null);
  // Newest conversations of the other channels, shown above the Zalo list in "Tất cả tin nhắn".
  const [navCollapsed, setNavCollapsed] = useState(() => { try { return localStorage.getItem('inbox-nav-collapsed') === '1'; } catch { return false; } });
  const toggleNav = () => setNavCollapsed((value) => { const next = !value; try { localStorage.setItem('inbox-nav-collapsed', next ? '1' : '0'); } catch { /* Storage is optional. */ } return next; });
  // ---- search across Zalo, Messenger, Mail and LinkedIn ----
  useEffect(() => { setInboxActiveChannel(channel); return () => setInboxActiveChannel(null); }, [channel]);
  const [query, setQuery] = useState('');
  const [contentHits, setContentHits] = useState<{ channel: string; accountId: string; threadId: string; snippet: string }[]>([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || !isTauri()) { setContentHits([]); setSearching(false); return; }
    let active = true;
    setContentHits([]);
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const hits = await invoke<typeof contentHits>('chat_search', { query: q });
        if (active) setContentHits(hits);
      } catch {
        if (active) setContentHits([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [query]);
  const groupNames = useMemo(() => new Map(groups.map(g => [g.id, g.name])), [groups]);
  const searchActive = !!query.trim();
  const everything = useMemo(() => {
    if (!searchActive) return [];
    const others = Object.entries(otherAccounts).flatMap(([accountId, snapshot]) =>
      snapshot.messages.map(m => ({ ...m, accountId })));
    return [...messages, ...others].sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
  }, [messages, otherAccounts, searchActive]);
  const results = useMemo<SearchResult[]>(() => {
    const q = fold(query.trim());
    if (!q) return [];
    const found = new Map<string, SearchResult>();
    const add = (result: SearchResult) => { const existing = found.get(result.key); if (!existing || (existing.match === 'text' && result.match === 'name')) found.set(result.key, result); };
    // Zalo: the conversations and messages held in memory
    const zalo = new Map<string, { name: string; group: boolean; last?: ZaloChatMessage; hit?: ZaloChatMessage; accountId: string }>();
    for (const m of everything) {
      const key = keyOf(m);
      const item = zalo.get(key) ?? { name: m.group ? (groupNames.get(m.threadId) || `Nhóm ${m.threadId}`) : `Hội thoại ${m.threadId}`, group: m.group, accountId: m.accountId ?? selectedAccount ?? 'zalo' };
      if (!m.group && !m.self && m.sender) item.name = m.sender;
      item.last = m;
      if (!m.unsupported && m.text && fold(m.text).includes(q)) item.hit = m;
      zalo.set(key, item);
    }
    for (const [key, item] of zalo) {
      const nickname = nicknameOf('zalo:' + item.accountId, key);
      const byName = fold(item.name).includes(q) || fold(nickname).includes(q);
      const shown = byName ? item.last : item.hit;
      if (!shown) continue;
      add({ key: `zalo:${key}`, channel: 'zalo', accountId: item.accountId, threadId: shown.threadId, name: nickname || item.name, preview: shown.text, timestamp: Number(shown.timestamp) > 0 ? (Number(shown.timestamp) < 1e12 ? Number(shown.timestamp) * 1000 : Number(shown.timestamp)) : 0, unread: false, match: byName ? 'name' : 'text', zaloKey: key });
    }
    // The other channels: titles and previews of the loaded conversations, plus messages found in the database
    const personal = messenger.accounts.find(a => a.id === 'personal')?.backgroundId;
    const byId = new Map<string, (typeof messenger.threads)[number]>();
    for (const channelId of ['messenger', 'mail', 'linkedin'] as const) {
      for (const thread of (channelId === 'messenger' ? messenger : channelId === 'mail' ? mail : linkedin).threads) {
        if (channelId === 'messenger' && contentHits.length) byId.set(threadPrefId({ accountId: thread.accountId, id: thread.id }), thread);
        const nickname = nicknameOf(chatAccount(channelId, thread.accountId, personal), thread.id);
        const byName = fold(thread.name).includes(q) || fold(nickname).includes(q);
        if (!byName && !fold(thread.preview).includes(q)) continue;
        add({ key: `${channelId}:${thread.accountId}:${thread.id}`, channel: channelId, accountId: thread.accountId, threadId: thread.id, name: nickname || thread.name, preview: thread.preview, ...(thread.avatar ? { avatar: thread.avatar } : {}), timestamp: thread.timestamp, unread: !!thread.unread, match: byName ? 'name' : 'text' });
      }
    }
    for (const hit of contentHits) {
      const thread = byId.get(threadPrefId({ id: hit.threadId, accountId: hit.accountId }));
      if (!thread) continue;
      add({ key: `messenger:${thread.accountId}:${thread.id}`, channel: 'messenger', accountId: thread.accountId, threadId: thread.id, name: nicknameOf(chatAccount('messenger', thread.accountId, personal), thread.id) || thread.name, preview: hit.snippet, ...(thread.avatar ? { avatar: thread.avatar } : {}), timestamp: thread.timestamp, unread: !!thread.unread, match: 'text' });
    }
    return rankResults([...found.values()]).slice(0, 60);
  }, [query, contentHits, everything, groupNames, selectedAccount, messenger.accounts, messenger.threads, mail.threads, linkedin.threads]);
  function pickResult(result: SearchResult) {
    setQuery('');
    setSelectedLabels([]);
    setUnread(false);
    if (result.channel === 'zalo') { setChannel('all'); setTab(threads.some(([key, t]) => key === result.zaloKey && isStranger(t)) ? 'strangers' : 'messages'); setSelected(result.zaloKey ?? ''); return; }
    setExternalAccount((previous) => ({ ...previous, [result.channel]: null }));
    setFocus({ channel: result.channel, accountId: result.accountId, threadId: result.threadId, nonce: Date.now() });
    setTab(result.channel === 'messenger' && messenger.threads.some(t => t.accountId === result.accountId && t.id === result.threadId && t.stranger) ? 'strangers' : 'messages');
    setChannel(result.channel);
    setSelected('');
  }
  const searchBox = <UnifiedSearch query={query} onQuery={setQuery} results={results} searching={searching} onPick={pickResult} onExpandNav={navCollapsed ? toggleNav : undefined} />;

  const owners = useMemo(() => ({
    messenger: new Map(messenger.accounts.map(a => [a.id, a])),
    mail: new Map(mail.accounts.map(a => [a.id, a])),
    linkedin: new Map(linkedin.accounts.map(a => [a.id, a])),
  }), [messenger.accounts, mail.accounts, linkedin.accounts]);
  const crossThreads = useMemo(() => {
    const compare = compareThreads(prefs);
    const channels = { messenger: messenger.threads, mail: mail.threads, linkedin: linkedin.threads };
    function* visible() {
      for (const channel of ['messenger', 'mail', 'linkedin'] as const) {
        for (const thread of channels[channel]) {
          const id = threadPrefId(thread);
          if (isHiddenThread(prefs[id], thread.timestamp) || !!thread.stranger !== (tab === 'strangers')) continue;
          if (!matchesLabel(id)) continue;
          if (unread && !isUnreadThread(thread, prefs[id])) continue;
          yield { channel, thread };
        }
      }
    }
    return firstRanked(visible(), 30, (a, b) => compare(a.thread, b.thread));
  }, [messenger.threads, mail.threads, linkedin.threads, prefs, tab, unread, matchesLabel]);
  const [externalAccount, setExternalAccount] = useState<Record<string, string | null>>({});
  const [connectFor, setConnectFor] = useState<'messenger' | 'mail' | 'linkedin' | null>(null);
  useEffect(() => { if (showAll) onLoadAllAccounts(); }, [showAll, accounts.length]);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [externalCurrent, setExternalCurrent] = useState<ExternalCurrent | null>(null);
  const [syncDetailsOpen, setSyncDetailsOpen] = useState(false);
  useEffect(() => { setSyncDetailsOpen(false); }, [status, groupSync]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chatHeader = useRef<HTMLElement>(null);
  const [chatHeaderHeight, setChatHeaderHeight] = useState(72);
  const connected = status === 'Đã kết nối · thử nghiệm';
  const loading = status === 'Đang tạo mã QR…' || status === 'Đã quét, chờ xác nhận' || status === 'Đang khôi phục kết nối…';
  const accountNames = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts]);
  const nameOfAccount = (id: string) => accountNames.get(id) || otherAccounts[id]?.name || `Tài khoản …${id.slice(-4)}`;
  // "All accounts" is read-only for accounts other than the connected one: their cached messages are tagged so keys never collide.
  const visibleMessages = useMemo(() => {
    if (!supported) return [];
    if (!showAll) return messages;
    const others = Object.entries(otherAccounts).filter(([id]) => id !== selectedAccount).flatMap(([id, snapshot]) => snapshot.messages.map((message) => ({ ...message, accountId: id })));
    return [...messages, ...others].sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
  }, [supported, showAll, messages, otherAccounts, selectedAccount]);
  const visibleGroups = useMemo(() => !supported ? [] : !showAll ? groups : [...groups, ...Object.entries(otherAccounts).filter(([id]) => id !== selectedAccount).flatMap(([id, snapshot]) => snapshot.groups.map((group) => ({ ...group, accountId: id })))], [supported, showAll, groups, otherAccounts, selectedAccount]);
  const { threads, byKey, conversations } = useMemo(() => {
    const items = new Map<string, Thread>();
    const conversations = new Map<string, ZaloChatMessage[]>();
    for (const group of visibleGroups) { const owner = (group as { accountId?: string }).accountId; items.set(`${owner ? `${owner}:` : ''}group:${group.id}`, { threadId: group.id, group: true, name: group.name || `Nhóm ${group.id}`, ...(owner ? { accountId: owner } : {}) }); }
    for (const message of visibleMessages) {
      const key = keyOf(message);
      const bucket = conversations.get(key);
      if (bucket) bucket.push(message);
      else conversations.set(key, [message]);
      const previous = items.get(key);
      items.delete(key);
      items.set(key, { threadId: message.threadId, group: message.group, last: message, replied: previous?.replied || message.self, ...(message.accountId ? { accountId: message.accountId } : {}),
        name: message.group ? previous?.name || threadName(message) : !message.self ? threadName(message) : previous?.name || threadName(message) });
    }
    const threads = Array.from(items.entries()).map(([key, item]): [string, Thread] => {
      const profile = !item.accountId ? threadProfiles[key] : undefined;
      return [key, { ...item, name: profile?.name || item.name, avatar: profile?.image }];
    }).reverse();
    return { threads, byKey: new Map(threads), conversations };
  }, [visibleGroups, visibleMessages, threadProfiles]);
  const friendSet = useMemo(() => friends ? new Set(friends) : null, [friends]);
  // A stranger is a direct chat with someone outside the friends list (only known once the list has loaded).
  const isStranger = (thread: Thread) => !thread.group && !thread.accountId && !thread.replied && !!thread.last && !!friendSet && thread.threadId !== selectedAccount && !friendSet.has(thread.threadId);
  const prefKey = (key: string, thread: Thread) => `${thread.accountId ?? selectedAccount ?? ''}|${thread.accountId ? (thread.group ? 'group:' : 'user:') + thread.threadId : key}`;
  const lastAt = (thread: Thread) => { const n = Number(thread.last?.timestamp); return n > 0 ? (n < 1e12 ? n * 1000 : n) : 0; };
  // A hidden conversation comes back as soon as it gets a message newer than the moment it was hidden.
  const isHidden = (key: string, thread: Thread) => { const hiddenAt = prefs[prefKey(key, thread)]?.hiddenAt; return !!hiddenAt && lastAt(thread) <= hiddenAt; };
  const listedThreads = threads.filter(([key, thread]) => (!unread || prefs[prefKey(key, thread)]?.unread) && (tab === 'strangers') === isStranger(thread) && !isHidden(key, thread) && matchesLabel(prefKey(key, thread)));
  const orderedThreads = pinnedFirst(listedThreads, ([key, thread]) => !!prefs[prefKey(key, thread)]?.pinned);
  const unreadIds = orderedThreads.map(([key, t]) => prefKey(key, t)).filter(id => prefs[id]?.unread);
  if (channel === 'all') {
    for (const { thread } of crossThreads) {
      const id = threadPrefId(thread);
      if (isUnreadThread(thread, prefs[id])) unreadIds.push(id);
    }
  }
  const stopSelecting = () => { setSelecting(false); setChecked(new Set()); };
  const toggleChecked = (id: string) => setChecked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const messengerRequests = messenger.threads.filter(t => t.stranger
    && (channel === 'all' || !externalAccount.messenger || externalAccount.messenger === t.accountId)
    && !isHiddenThread(prefs[threadPrefId(t)], t.timestamp)
    && matchesLabel(threadPrefId(t))).length;
  const zaloRequests = threads.filter(([key, t]) => isStranger(t) && !isHidden(key, t)
    && matchesLabel(prefKey(key, t))).length;
  function resetFilters() {
    setSelectedLabels([]);
    setUnread(false);
    changeFolder('messages');
  }
  const pickedAccount = external ? externalAccount[channel] : showAll ? null : selectedAccount;
  const pinScope = JSON.stringify([channel, pickedAccount || null,
    external && pickedAccount ? owners[external.channel].get(pickedAccount)?.backgroundId ?? null : null]);
  const filters: ListFilters = {
    pinScope,
    togglePin: id => {
      toggleLabelPin(id, pinScope);
      if (channel === 'mail') setSelectedLabels(prev => prev.filter(item => item !== id));
    },
    unread, setUnread, labels: activeLabels,
    toggle: id => {
      stopSelecting();
      setSelectedLabels(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
    },
    reset: resetFilters, manage: () => setLabelManager(true), markRead: markListRead,
  };
  function changeFolder(next: MessageFolder) {
    if (next === tab) return;
    setTab(next);
    setSelected('');
    setFocus(null);
    stopSelecting();
  }
  const [privateChat, setPrivateChat] = useState<{ owner: string; thread: Thread }>();
  const current = byKey.get(selected) ?? (privateChat && privateChat.owner === selectedAccount &&
    selected === 'user:' + privateChat.thread.threadId ? privateChat.thread : undefined);
  const ownerId = current?.accountId || selectedAccount;
  useActiveThread(!external && current && ownerId ? prefKey(selected, current) : undefined);
  const backgroundId = ownerId ? 'zalo:' + ownerId : undefined;
  const labelOwner = external ? pickedAccount || externalCurrent?.thread.accountId : ownerId;
  const labelAccount = external && labelOwner
    ? chatAccount(external.channel, labelOwner, owners[external.channel].get(labelOwner)?.backgroundId)
    : external ? undefined : backgroundId;
  const conversation = useMemo(() => conversations.get(selected) ?? [], [conversations, selected]);
  useThreadAgentContext({ channel: 'zalo', accountId: ownerId, threadId: current ? selected : undefined, name: current?.name, messages: conversation, disabled: !!external });
  const commonGroups = useMemo(() => {
    const members = new Map<string, Map<string, string>>();
    for (const m of visibleMessages) {
      if (!m.group || m.self || !m.senderId || m.accountId) continue;
      const shared = members.get(m.senderId) ?? new Map<string, string>();
      shared.set(m.threadId, groupNames.get(m.threadId) || threadName(m));
      members.set(m.senderId, shared);
    }
    return members;
  }, [visibleMessages, groupNames]);
  function memberProfile(m: ZaloChatMessage): Profile {
    const id = m.senderId;
    const local = !current?.accountId && !m.accountId;
    const valid = local && id && /^[1-9]\d{0,127}$/.test(id) && id !== selectedAccount;
    const person = valid ? threadProfiles['user:' + id] : undefined;
    const name = person?.name || m.sender || 'Thành viên';
    return { network: 'Zalo', name, gender: person?.gender, image: person?.image, memberOf: current?.name,
      friends: valid ? friendSet?.has(id) : undefined,
      groups: valid ? Array.from(commonGroups.get(id)?.values() ?? []) : undefined,
      onCall: valid ? () => { void openZaloForCall(name).then(setCallNote); } : undefined,
      onChat: valid && connected && selectedAccount ? () => {
        const thread = { threadId: id, group: false, name, avatar: person?.image };
        setPrivateChat({ owner: selectedAccount, thread });
        setSelected('user:' + id);
        onSelectThread(thread);
      } : undefined };
  }
  const members = useMemo(() => {
    const list = new Map<string, Profile>();
    if (current?.group) {
      for (const m of conversation) if (!m.self && m.senderId) list.set(m.senderId, memberProfile(m));
    }
    return list;
  }, [conversation, current, selectedAccount, connected, threadProfiles, commonGroups, friendSet, onSelectThread]);
  const direct = current && !current.group && !current.accountId ? current.threadId : undefined;
  const profile: Profile | undefined = current ? {
    network: 'Zalo', gender: direct ? threadProfiles['user:' + direct]?.gender : undefined, scope: chatScope(backgroundId, selected), name: current.name, image: current.avatar, group: current.group, members,
    onChat: direct ? () => {
      if (!connected) { onOpenSettings(); return; }
      if (!verifiedDirect.includes(direct)) { onVerifyDirect(direct); return; }
      requestAnimationFrame(() => inputRef.current?.focus());
    } : undefined,
    onCall: direct ? startZaloCall : undefined,
    friends: direct ? friendSet?.has(direct) : undefined,
    groups: direct ? Array.from(commonGroups.get(direct)?.values() ?? []) : undefined,
  } : undefined;
  const lastSent = useMemo(() => lastOwn(conversation), [conversation]);
  useSyncExternalStore(subscribeDelivery, deliveryVersion);
  useLayoutEffect(() => {
    const header = chatHeader.current;
    if (!header) return;
    const measure = () => setChatHeaderHeight(header.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const draft = drafts[selected] ?? '';
  const quote = useChatReply(`${selectedAccount}|${selected}`, inputRef, draft, conversation);
  const quoted = quote.text;
  const draftBytes = new TextEncoder().encode(quoted).length;
  const overLimit = draftBytes > 10000;
  const verified = !!current && !current.accountId && (current.group ? verifiedGroups.includes(current.threadId) : verifiedDirect.includes(current.threadId));
  const foreign = !!current?.accountId;
  const canCompose = !!current && !foreign && connected && verified && !sending;
  const links = useMemo(() => {
    const found = new Set<string>();
    for (const message of conversation) {
      if (message.kind) continue;
      for (const match of message.text.match(/https?:\/\/[^\s<>]+/gi) ?? []) {
        const candidate = match.replace(/[.,!?;:]+$/, '');
        try { const url = new URL(candidate); if (url.protocol === 'http:' || url.protocol === 'https:') found.add(url.href); } catch { /* Ignore malformed text. */ }
      }
    }
    return Array.from(found);
  }, [conversation]);
  const attachmentFor = (message: ZaloChatMessage) => attachments[`${keyOf(message)}:${message.id}`];
  const sharedImages = useMemo(() => conversation.filter((message) => message.kind === 'image' || attachmentFor(message)?.kind === 'image').map((message) => ({ ...message, attachment: attachmentFor(message) })), [conversation, attachments]);
  const sharedFiles = useMemo(() => conversation.filter((message) => message.kind === 'file' || attachmentFor(message)?.kind === 'file').map((message) => ({ ...message, attachment: attachmentFor(message) })), [conversation, attachments]);
  function insertText(text: string) {
    if (!current) return;
    const input = inputRef.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? start;
    setDrafts((previous) => ({ ...previous, [selected]: draft.slice(0, start) + text + draft.slice(end) }));
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + text.length, start + text.length); });
  }
  const [callNote, setCallNote] = useState('');
  function startZaloCall() { if (current) void openZaloForCall(current.name).then(setCallNote); }
  async function sendFiles(files: File[]) {
    if (!current || preparing || !canCompose) return;
    const { sendable, skipped } = planFiles(files);
    setPreparing(true); setFileError('');
    const problems: string[] = [];
    try {
      for (const file of sendable) {
        try {
          const { width, height } = await inspectFile(file);
          if (!(await onSendFile(current, file, width, height))) problems.push('Không thể xác nhận gửi. Kiểm tra Zalo trước khi thử lại.');
        } catch (error) { problems.push(error instanceof Error ? error.message : 'Không thể đọc tệp hoặc ảnh đã chọn.'); }
      }
    } finally { setPreparing(false); }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const drop = useFileDrop((files) => void sendFiles(files), canCompose && !preparing);
  async function submit() {
    if (!current || !canCompose || !draft.trim() || overLimit) return;
    const text = draft;
    if (await onSend(current, quoted, quote.reply?.nativeId, quote.nativeQuote)) { quote.cancel(); setDrafts((previous) => previous[selected] === text ? { ...previous, [selected]: '' } : previous); }
  }
  const accountCount = { messenger: messenger.accounts.length, zalo: accounts.length, mail: mail.accounts.length, linkedin: linkedin.accounts.length };
  const allChannels = ['messenger', 'zalo', 'mail', 'linkedin'] as const;
  const channelsWithAccounts = allChannels.filter((id) => id === 'zalo' || id === 'messenger' || accountCount[id] > 0 || channel === id);
  return <section className={'inbox-shell' + (customerOpen && external?.channel !== 'mail' ? '' : ' customer-hidden') + (navCollapsed ? ' nav-collapsed' : '')} aria-label="Hộp thư">
    <aside className="unified-inbox-nav" aria-label="Điều hướng hộp thư" inert={navCollapsed}>
      <div className="unified-nav-heading"><Icon name="mail" size={20} /><strong>Hộp thư</strong><button type="button" className="unified-nav-collapse" aria-label="Thu gọn thanh bên" title="Thu gọn thanh bên" onClick={toggleNav}><Icon name="chevron" size={16} /></button></div>
      <nav aria-label="Kênh liên lạc">
        <button type="button" className={'unified-nav-item' + (channel === 'all' ? ' active' : '')} aria-pressed={channel === 'all'} onClick={() => { setChannel('all'); resetFilters(); stopSelecting(); setSelected(''); }}><Icon name="mail" size={19} />Tất cả tin nhắn<NavBadge count={totalUnread} live /></button>
        {channelsWithAccounts.map((id) => <div key={id} className="unified-nav-channel">
          <button type="button" className={'unified-nav-item' + (channel === id ? ' active' : '')} aria-pressed={channel === id} onClick={() => { setChannel(id); resetFilters(); setFocus(null); stopSelecting(); setSelected(''); }}>
            {id === 'messenger' ? <img className="unified-channel-logo" src="/brand-icons/messenger.svg" alt="" /> : id === 'zalo' ? <img className="unified-channel-logo" src="/brand-icons/zalo.png" alt="" /> : id === 'mail' ? <img className="unified-channel-logo" src="/brand-icons/gmail.png" alt="" /> : <img className="unified-channel-logo" src="/brand-icons/linkedin.png" alt="" />}{CHANNEL_NAMES[id]}<NavBadge count={id === 'zalo' ? zaloTotal : externalUnread(id)} live />
          </button>
          {channel === id && <div className="unified-nav-accounts" role="group" aria-label={`Tài khoản ${CHANNEL_NAMES[channel]}`}>
            {external ? <AccountPicker
              total={externalUnread(external.channel)}
              accounts={external.accounts.map(a => ({
                ...a, name: a.name || a.id,
                unread: channel === 'mail' ? a.unread ?? 0 : chatUnread.get(channel + ':' + a.id) ?? 0,
              }))}
              selected={externalAccount[channel] ?? null}
              onSelect={id => {
                setExternalAccount(prev => ({ ...prev, [channel]: id }));
                setSelectedLabels([]);
                if (channel === 'mail') external.markSeen?.(id);
              }}
              onAdd={() => setConnectFor(external.channel)}
            /> : <AccountPicker
              total={zaloTotal}
              accounts={accounts.map(a => ({
                id: a.id, name: a.name || `Tài khoản …${a.id.slice(-4)}`, connected: !!a.connected,
                avatar: accountAvatars[a.id] || (a.connected && a.id === selectedAccount ? accountAvatar ?? undefined : undefined),
                unread: zaloUnread.get(a.id) ?? 0,
              }))}
              selected={viewAll ? null : selectedAccount ?? null}
              onSelect={id => {
                stopSelecting();
                setSelectedLabels([]);
                setViewAll(id === null);
                setSelected('');
                if (id) onSwitchAccount(id);
              }}
              onAdd={onAddAccount}
            />}
            {channel === 'mail' && <MailFolders />}
            {(channel === 'messenger' || channel === 'zalo') && accountCount[channel] > 0 &&
              <MessageFolders folder={tab} count={channel === 'messenger' ? messengerRequests : zaloRequests} onChange={changeFolder} />}
            <LabelShortcuts filters={filters} />
          </div>}
        </div>)}
      </nav>
      {channel === 'all' && <LabelShortcuts filters={filters} />}
    </aside>
    {external ? <ChannelInbox filters={external.channel === 'mail' ? undefined : filters} controller={external} folder={external.strangerTab ? tab : 'messages'} accountId={externalAccount[external.channel] ?? null} connecting={false} onAddAccount={() => setConnectFor(external.channel)} focus={focus && focus.channel === external.channel ? focus : null} matchesLabel={matchesLabel} searchSlot={searchBox} prefs={prefs} onPref={updatePref} onManageLabels={() => setLabelManager(true)} panel={external.channel === 'mail' ? undefined : { open: customerOpen, onToggle: () => setCustomerOpen((value) => !value), onHeight: setChatHeaderHeight, onCurrent: setExternalCurrent }} /> : <>
    <aside className="inbox-list" aria-label="Danh sách hội thoại">
      {searchBox}
      {!connected && !loading && <div className="inbox-reconnect"><p>{cacheStatus === 'ready' ? 'Đây là dữ liệu đã lưu. Cần kết nối lại để tiếp tục đồng bộ.' : 'Kết nối Zalo để đồng bộ dữ liệu.'}</p><button type="button" className="inbox-settings" onClick={onOpenSettings}>{cacheStatus === 'ready' ? 'Kết nối lại' : 'Kết nối Zalo'}</button></div>}
      {!selecting && <ThreadFilters filters={filters} unreadIds={unreadIds} onSyncDetails={() => setSyncDetailsOpen(true)} select={() => setSelecting(true)}
        empty={!orderedThreads.length && !(channel === 'all' && crossThreads.length)} />}
      {tab === 'strangers' && !friends && <p className="inbox-list-note">{connected ? 'Đang tải danh sách bạn bè…' : 'Kết nối Zalo để phân biệt tin nhắn người lạ.'}</p>}
      {(syncDetailsOpen || !connected || cacheStatus === 'error' || sessionWarning || groupSync === 'error' || groupSync === 'loading') && <div className="inbox-sync-status">
        <div className="inbox-sync-summary">
          <button type="button" aria-expanded={syncDetailsOpen} aria-controls="inbox-sync-details" onClick={() => setSyncDetailsOpen((open) => !open)}>Đồng bộ {syncDetailsOpen ? '▴' : '▾'}</button>
          <span role="status">{!connected ? 'Ngoại tuyến' : cacheStatus === 'error' || sessionWarning || groupSync === 'error' ? 'Cần chú ý' : groupSync === 'loading' ? 'Đang tải nhóm…' : groupSync === 'idle' ? 'Chưa tải nhóm' : groupSync === 'empty' ? 'Chưa thấy nhóm' : 'Có thể chưa đầy đủ'}</span>
          {connected && groupSync !== 'loading' && <button type="button" onClick={() => void onRefreshGroups()}>Đồng bộ lại nhóm</button>}
        </div>
        <div id="inbox-sync-details" hidden={!syncDetailsOpen}>
          <p>{!connected ? 'Dữ liệu cục bộ có thể cũ và chưa đầy đủ.' : groupSync === 'loading' ? 'Đang tải danh sách nhóm…' : groupSync === 'error' ? groupSyncError || 'Không tải đầy đủ danh sách nhóm.' : groupSync === 'empty' ? 'Zalo chưa trả về nhóm nào. Dữ liệu đã lưu được giữ lại và có thể chưa cập nhật.' : groupSync === 'idle' ? 'Chưa nhận được trạng thái đồng bộ nhóm.' : 'Danh sách nhóm có thể chưa đầy đủ.'}</p>
          {connected && <p>Chat cá nhân chỉ hiện khi có tin mới hoặc đã lưu; chưa đồng bộ từ điện thoại.</p>}
          {cacheStatus === 'error' && <p role="alert">Không đọc hoặc lưu được cache cục bộ; đồng bộ Zalo vẫn có thể tiếp tục.</p>}
          {sessionWarning && <p role="alert">{sessionWarning}</p>}
        </div>
      </div>}
      {selecting && <BulkBar activeId={current ? prefKey(selected, current) : undefined} onCloseActive={() => setSelected('')} profiles={[
        ...(channel === 'all' ? crossThreads.map(({ thread }) => ({ ...thread, id: threadPrefId(thread) })) : []),
        ...orderedThreads.map(([key, item]) => ({ ...item, id: prefKey(key, item) })),
      ]} checked={checked} onChange={setChecked} onDone={stopSelecting} />}
      <nav aria-label="Hội thoại Zalo" className="inbox-threads">
        {unread && !unreadIds.length && <p className="inbox-list-note">Không có hội thoại chưa đọc.</p>}
        {!unread && channel === 'zalo' && tab === 'strangers' && friends && !orderedThreads.length && <p className="inbox-list-note">Chưa có tin nhắn người lạ.</p>}
        {channel === 'all' && crossThreads.map(({ channel: from, thread }) => {
          const owner = owners[from].get(thread.accountId);
          return <div key={`${from}:${thread.accountId}:${thread.id}`} className={'inbox-thread-row' + (selecting ? ' selecting' : '')} onClickCapture={selecting ? (event) => { event.preventDefault(); event.stopPropagation(); toggleChecked(threadPrefId(thread)); } : undefined}>
            {selecting && <input type="checkbox" className="inbox-thread-check" checked={checked.has(threadPrefId(thread))} onChange={() => {}} aria-label={`Chọn ${thread.name}`} />}
            <ChannelThreadItem thread={thread} pinned={prefs[threadPrefId(thread)]?.pinned} scope={chatScope(chatAccount(from, thread.accountId, owner?.backgroundId), thread.id)} owner={{ name: owner?.name || CHANNEL_NAMES[from], avatar: owner?.avatar }} channelLabel={CHANNEL_NAMES[from]} unread={isUnreadThread(thread, prefs[threadPrefId(thread)])} onMarkRead={() => { updatePref(threadPrefId(thread), { unread: false, readAt: Date.now() }); (from === 'messenger' ? messenger : from === 'mail' ? mail : linkedin).markSeen?.(thread.accountId, thread.id); }} onClick={() => { setExternalAccount((previous) => ({ ...previous, [from]: null })); setFocus({ channel: from, accountId: thread.accountId, threadId: thread.id, nonce: Date.now() }); setChannel(from); setSelected(''); }} />
          </div>;
        })}
        {orderedThreads.map(([key, item]) => { const id = prefKey(key, item); const pref = prefs[id]; return <div key={key} className={'inbox-thread-row' + (selecting ? ' selecting' : '')} onClickCapture={selecting ? (event) => { event.preventDefault(); event.stopPropagation(); toggleChecked(id); } : undefined} onContextMenu={(event) => { event.preventDefault(); menu.open(id, { bottom: event.clientY, right: event.clientX + 190 }); }}>{selecting && <input type="checkbox" className="inbox-thread-check" checked={checked.has(id)} onChange={() => {}} aria-label={`Chọn ${item.name}`} />}<button type="button" className={'inbox-thread' + (selected === key ? ' selected' : '') + (pref?.unread ? ' marked-unread' : '')} aria-pressed={selected === key} onClick={() => { setSelected(key); if (pref?.unread) markListRead([id]); if (item.accountId) return; onSelectThread(item); if (item.group && connected && verifiedGroups.includes(item.threadId)) void onLoadHistory(item.threadId); }}><span className="inbox-thread-avatar"><ConversationAvatar key={item.avatar || item.name} name={item.name} image={item.avatar} />{showAll && <span className="inbox-thread-account-avatar" title={accounts.find((account) => account.id === (item.accountId ?? selectedAccount))?.name || "Tài khoản Zalo"}><ConversationAvatar key={accountAvatars[item.accountId ?? selectedAccount ?? ""] || item.accountId || selectedAccount || "account"} name={accounts.find((account) => account.id === (item.accountId ?? selectedAccount))?.name || "Z"} image={accountAvatars[item.accountId ?? selectedAccount ?? ""] || (!item.accountId && connected ? accountAvatar ?? undefined : undefined)} /></span>}</span><span className="inbox-thread-content"><span className="inbox-thread-heading"><span className="inbox-thread-title"><ChatName name={item.name} scope={chatScope('zalo:' + (item.accountId ?? selectedAccount), key)} /></span>{labelsOf(labelState, id).length > 0 && <span className="inbox-thread-labels">{labelsOf(labelState, id).slice(0, 3).map((label) => <LabelChip key={label.id} label={label} />)}</span>}</span><span className="inbox-thread-preview">{item.last ? <>{item.last.self ? 'Bạn: ' : ''}{item.last.text === '[Tệp Zalo chưa được hỗ trợ]' || item.last.kind === 'file' ? <><Icon name="paperclip" size={14} /> {item.last.kind === 'file' ? item.last.text : 'Tệp đính kèm'}</> : item.last.kind === 'image' ? <><Icon name="media" size={14} /> {item.last.text}</> : item.last.text}</> : 'Chọn để tải tin nhắn'}</span></span><ThreadMeta time={item.last ? timeLabel(item.last.timestamp) : ''} pinned={pref?.pinned} unread={pref?.unread} /></button><ThreadMoreButton expanded={menu.openId === id} onClick={(event) => menu.toggle(id, event.currentTarget.getBoundingClientRect())} />{menu.openId === id && <ThreadMenu id={id} pref={pref} menu={menu} onPref={updatePref} onHidden={() => { if (selected === key) setSelected(''); }} onManageLabels={() => setLabelManager(true)} />}</div>; })}
      </nav>
    </aside>
    <div className="inbox-main" {...drop.props}>
      {drop.over && <div className="chat-drop-overlay" aria-hidden="true"><span>Thả tệp để gửi</span><small>{FILE_TYPES_HINT} {FILE_DROP_HINT}</small></div>}
      <ConversationChatHeader prefs={prefs} onPref={updatePref} backgroundId={backgroundId} labelKey={current ? prefKey(selected, current) : undefined} manageLabels={() => setLabelManager(true)}
        replySettings={current && backgroundId ? {
          thread: selected, messages: conversation,
          blocked: !canCompose || preparing || !!draft || !!quote.reply,
          draft: text => setDrafts(prev => prev[selected] ? prev : { ...prev, [selected]: text }),
          typing: () => zaloInvoke('zalo_typing', { account: ownerId, threadId: current.threadId, group: current.group }),
          send: text => onSend(current, text),
        } : undefined}
        headerRef={chatHeader} thread={current} profile={profile}
        subtitle={connected ? 'Zalo · Đã kết nối' : `Zalo · ${status}`}
        onPopout={current && !current.accountId ? () => openPopupChat({ key: `zalo:${keyOf({ threadId: current.threadId, group: current.group } as ZaloChatMessage)}`, channel: 'zalo', name: current.name, avatar: current.avatar, threadId: current.threadId, group: current.group }) : undefined}
        open={customerOpen} onToggle={() => setCustomerOpen((value) => !value)} onCall={current && !current.group && !current.accountId ? startZaloCall : undefined}
      />
      {callNote && <div className="conversation-chat-status" role="status">{callNote} <button type="button" onClick={() => setCallNote('')}>Đóng</button></div>}
      {error && <div className="inbox-error" role="alert">{error}</div>}
      {notice && <div className="conversation-chat-status" role="status">{notice}</div>}
      {current?.group && <div className="conversation-chat-status" role="status">{!connected ? 'Đã ngắt kết nối; lịch sử có thể chưa đầy đủ.' : !verified ? 'Nhóm lưu cục bộ chưa được xác minh trong phiên này.' : history[current.threadId] === 'loading' ? 'Đang tải tin nhắn nhóm…' : history[current.threadId] === 'error' ? <>Không tải được lịch sử nhóm. <button type="button" onClick={() => void onLoadHistory(current.threadId)} disabled={!connected}>Thử lại</button></> : history[current.threadId] === 'partial' ? 'Chỉ tải tin văn bản từ trang gần nhất (tối đa 50 tin), có thể chưa đầy đủ.' : <>Chưa tải lịch sử nhóm. <button type="button" onClick={() => void onLoadHistory(current.threadId)}>Tải tin</button></>}</div>}
      {current && !current.group && connected && !verified && <div className="conversation-chat-status">{directVerification[current.threadId] === 'loading' ? 'Đang xác minh liên hệ với Zalo…' : <>{directVerificationMessage(directVerification[current.threadId])} <button type="button" onClick={() => void onVerifyDirect(current.threadId)}>Thử lại</button></>}</div>}
      {foreign && current?.accountId && <div className="conversation-chat-status" role="status">Tin nhắn đã lưu của tài khoản {nameOfAccount(current.accountId)}. <button type="button" onClick={() => { setViewAll(false); setChannel('zalo'); setSelected(''); onSwitchAccount(current.accountId!); }}>Chuyển sang tài khoản này để trả lời</button></div>}
      <ConversationChatArea backgroundId={backgroundId} backgroundThread={current ? selected : undefined}
        reactionScope={current && selectedAccount && verified && connected ? { channel: 'zalo', account: selectedAccount, threadId: current.threadId, group: current.group } : undefined}
        messages={conversation}
        resetKey={selected}
        empty={!supported ? <ConversationEmpty iconName="chat" title={`${CHANNEL_NAMES[channel]} chưa được hỗ trợ`}>Kênh này chưa có kết nối. Hiện chỉ Zalo cá nhân dùng được.</ConversationEmpty> : !current ? <ConversationEmpty iconName="chat" title={threads.length ? 'Chọn một hội thoại' : loading ? 'Đang kết nối Zalo' : connected ? 'Chưa có tin nhắn mới' : 'Chưa kết nối Zalo'}>{threads.length ? 'Chọn hội thoại bên trái để xem nội dung và trả lời.' : loading ? 'Hoàn tất kết nối để xem tin nhắn trong phiên này.' : connected ? 'Tin nhắn văn bản nhận được trong phiên sẽ xuất hiện tại đây.' : 'Mở Cài đặt để kết nối tài khoản Zalo.'}</ConversationEmpty> : conversation.length === 0 ? <ConversationEmpty title="Chưa có tin nhắn văn bản">{connected && current.group && history[current.threadId] === 'loading' ? 'Đang tải tin nhắn nhóm…' : current.group ? 'Dữ liệu hiển thị có thể chưa đầy đủ.' : 'Nhập tin nhắn bên dưới để bắt đầu trò chuyện.'}</ConversationEmpty> : undefined}
        showSenderNames={!!current?.group}
        renderAvatar={m => profile && <ProfileAvatar profile={current?.group ? (m.senderId && members.get(m.senderId)) || memberProfile(m) : profile} />}
        isMedia={(m) => attachmentFor(m)?.kind === 'image' && !!attachmentFor(m)?.preview}
        renderBody={(m) => <ZaloMessageBody message={m} attachment={attachmentFor(m)} onDownload={() => onDownloadAttachment(m, m.id)} onLoadVideo={() => onLoadVideo(m, m.id)} />}
        canReply={connected && !foreign}
        onReply={m => quote.start(m, attachmentFor(m))}
        downloadOf={(m) => { const file = attachmentFor(m); return file?.available ? () => onDownloadAttachment(m, m.id) : file?.kind === 'image' && file.preview ? () => saveImage(file.preview!) : null; }}
        copyOf={(m) => messageCopy(m, attachmentFor(m))}
        statusOf={(m) => {
          if (m !== lastSent) return null;
          // Sent = Zalo returned a server id; delivered/seen only from Zalo receipt events.
          return messageStatus({ id: m.id, receipt: selectedAccount ? readDelivery(selectedAccount, m.group, m.threadId, m.id) : undefined });
        }}
        typeLabel={(m) => m.kind === 'image' ? 'Ảnh' : m.kind === 'file' || attachmentFor(m) ? 'Tệp' : 'Tin nhắn văn bản'}
      />
      <ConversationChatInput media={()=>conversation.map(m=>attachmentFor(m)?.preview)} accountKey={backgroundId} threadKey={selected}
        draft={draft}
        onDraftChange={(value) => setDrafts((previous) => ({ ...previous, [selected]: value }))}
        onSubmit={() => void submit()}
        inputRef={inputRef}
        inputId="zalo-message-input"
        hintId="zalo-message-limit"
        placeholder={!current ? 'Chọn hội thoại để nhập tin nhắn' : foreign ? 'Chuyển sang tài khoản này để gửi tin nhắn' : !connected ? 'Kết nối lại để gửi tin nhắn' : !verified ? 'Hội thoại chưa được xác minh trong phiên' : 'Nhập tin nhắn…'}
        hint={foreign ? null : overLimit ? `Tin nhắn vượt giới hạn 10.000 byte (${draftBytes} byte).` : current && connected && !verified ? 'Hội thoại chưa được xác minh' : draftBytes > 8000 ? `${draftBytes}/10.000 byte` : null}
        disabled={!canCompose}
        canSend={canCompose && !!draft.trim() && !overLimit}
        sending={sending}
        overLimit={overLimit}
        maxLength={10000}
        reply={quote.reply}
        onCancelReply={quote.cancel}
        onPasteFiles={canCompose && !preparing ? (files) => void sendFiles(files) : undefined}
        toolbar={<ChatInputTools disabled={!canCompose} attachDisabled={!canCompose || preparing || sending} onInsert={insertText} onAttach={() => fileInput.current?.click()} />}
      />
      {fileError && <div className="inbox-chat-status" role="alert">{fileError} <button type="button" onClick={() => setFileError('')}>Đóng</button></div>}
      <input ref={fileInput} type="file" multiple accept={CHAT_ACCEPT} hidden aria-label="Chọn tệp để gửi" onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ''; if (picked.length) void sendFiles(picked); }} />
    </div>
    </>}
    {connectFor && (() => { const controller = connectFor === 'messenger' ? messenger : connectFor === 'linkedin' ? linkedin : mail; const Form = controller.ConnectForm; return <dialog className="key-dialog channel-connect" ref={(node) => { if (node && !node.open) node.showModal(); }} aria-label={`Thêm tài khoản ${controller.label}`} onCancel={(event) => { event.preventDefault(); setConnectFor(null); }}><h2>Thêm tài khoản {controller.label}</h2><Form onDone={() => setConnectFor(null)} onCancel={() => setConnectFor(null)} /></dialog>; })()}
    {labelManager && <ConversationLabels key={labelAccount} account={labelAccount}
      accountName={labelOwner && (external ? owners[external.channel].get(labelOwner)?.name : accounts.find(a => a.id === labelOwner)?.name) || labelOwner || ''}
      pinScope={pinScope} togglePin={filters.togglePin} onClose={() => setLabelManager(false)} />}
    {!external && <ConversationSidebarRight scope={chatScope(backgroundId, current ? selected : undefined)} labels={current ? labelsOf(labelState, prefKey(selected, current)) : []} onRemoveLabel={(labelId) => current && toggleLabel(prefKey(selected, current), labelId)} onManageLabels={() => setLabelManager(true)} open={customerOpen} headingHeight={chatHeaderHeight} person={current ? { profile, name: current.name, subtitle: `Zalo · ${current.group ? 'Nhóm' : 'Cá nhân'}`, avatar: <ConversationAvatar key={current.avatar || current.name} name={current.name} image={current.avatar} /> } : null}>
      <ConversationAssets key={selected || 'empty'} images={sharedImages} files={sharedFiles} links={links} onDownload={(id) => current ? onDownloadAttachment(current, id) : Promise.reject(new Error('Hội thoại không khả dụng.'))} />
    </ConversationSidebarRight>}
    {external && external.channel !== 'mail' && (() => { const thread = externalCurrent?.thread; const threadKey = thread ? threadPrefId(thread) : ''; return <ExternalChatPanel scope={thread ? chatScope(chatAccount(external.channel, thread.accountId, owners[external.channel].get(thread.accountId)?.backgroundId), thread.id) : undefined} current={externalCurrent} channelLabel={external.label} accountName={thread ? external.accounts.find((account) => account.id === thread.accountId)?.name || thread.accountId : ''} labels={thread ? labelsOf(labelState, threadKey) : []} onRemoveLabel={(labelId) => thread && toggleLabel(threadKey, labelId)} onManageLabels={() => setLabelManager(true)} open={customerOpen} headingHeight={chatHeaderHeight} />; })()}
  </section>;
}
