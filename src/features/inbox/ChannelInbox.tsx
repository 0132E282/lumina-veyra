import { makeVeyraThreadContext } from '@/features/agent/thread-context';
import { ui } from '@/components/ui';
import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { BulkBar } from '@/features/inbox/BulkBar';
import { connectPanelLayout, shouldShowConnectPanel } from '@/features/inbox/connect-panel';
import {
  compareThreads,
  hasMultipleSenders,
  isHiddenThread,
  isUnreadThread,
  messageKey,
  QUICK_REACTIONS,
  threadPrefId,
  type ChannelController,
  type ChannelMessage,
  type ChannelThread,
  type ThreadPref,
} from '@/features/inbox/channel';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import {
  CHAT_ACCEPT,
  FILE_DROP_HINT,
  FILE_TYPES_HINT,
  inspectFile,
  planFiles,
  skippedNote,
} from '@/features/inbox/chat-file';
import { ConversationChatHeader } from '@/features/inbox/ChatHeaderTools';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { chatAccount, chatScope } from '@/features/inbox/ChatOrganizer';
import { messageCopy, saveImage } from '@/features/inbox/clipboard';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { chatEmptyState } from '@/features/inbox/chat-empty-state';
import { ConversationEmpty } from '@/features/inbox/ConversationEmpty';
import { flashRow } from '@/features/inbox/flash-row';
import { MailReader } from '@/features/inbox/MailReader';
import type { MessageFolder } from '@/features/inbox/MessageFolders';
import { openPopupChat, setMainOpenChat } from '@/features/inbox/popup-chats';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { RichTextComposer, type RichComposerHandle, type RichValue } from '@/features/inbox/RichTextComposer';
import { scrollListToTop } from '@/features/inbox/scroll-top';
import { ThreadFilters, type ListFilters } from '@/features/inbox/ThreadFilters';
import { ThreadMenu, ThreadMoreButton, useThreadMenu } from '@/features/inbox/ThreadMenu';
import { useChatReply } from '@/features/inbox/useChatReply';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { usePersistedDrafts } from '@/features/inbox/usePersistedDrafts';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

const syncBtn =
  'cursor-pointer border-0 bg-transparent px-0 py-[3px] text-[length:inherit] leading-[inherit] font-semibold text-[#175cd3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0068ff] disabled:cursor-not-allowed dark:text-(--blue)';
const listNote = 'm-0 px-[15px] py-3 text-[13px] text-[#667085]';

const EMPTY_MESSAGES: ChannelMessage[] = [];
/** Wiring for the info panel the inbox shell draws next to the chat (same panel as Zalo). */
export type ChatPanel = {
  open: boolean;
  onToggle: () => void;
  onHeight: (height: number) => void;
  onCurrent: (current: { profile?: Profile; thread: ChannelThread; messages: ChannelMessage[] } | null) => void;
};

// Thread list + chat for any channel that implements ChannelController. Renders two grid children
// (list, main) so it can replace the Zalo list/main inside the inbox shell.
const CHANNEL_LOGO: Record<string, string> = {
  messenger: '/brand-icons/messenger.svg',
  mail: '/brand-icons/gmail.png',
  linkedin: '/brand-icons/linkedin.png',
  discord: '/brand-icons/discord.svg',
  telegram: '/brand-icons/telegram.svg',
};
export function ChannelInbox({
  filters,
  controller,
  folder: tab = 'messages',
  accountId,
  spaceId,
  connecting,
  onAddAccount,
  connectPanel,
  onDismissConnect,
  focus,
  panel,
  prefs,
  onPref,
  onManageLabels,
  matchesLabel,
  searchSlot,
}: {
  filters?: ListFilters;
  controller: ChannelController;
  folder?: MessageFolder;
  accountId: string | null;
  /** The server picked in the sidebar; its conversations list in their own order under category headers. */ spaceId?:
    string | null;
  connecting: boolean;
  onAddAccount: () => void;
  /** Replaces the chat area (inline sign-in card, no dialog). */ connectPanel?: ReactNode;
  /** Closes the inline sign-in card when the user opens a conversation. */ onDismissConnect?: () => void;
  /** Opens this conversation when it changes (used by the all-channels list). */ focus?: {
    accountId: string;
    threadId: string;
    nonce: number;
  } | null;
  panel?: ChatPanel;
  prefs?: Record<string, ThreadPref>;
  onPref?: (id: string, patch: ThreadPref) => void;
  onManageLabels?: () => void;
  matchesLabel?: (id: string) => boolean;
  /** Rendered at the top of the list (the unified search box and its results). */ searchSlot?: ReactNode;
}) {
  const { threads, messages, accounts, status, error, canSend, composeHint, loadingThread } = controller;
  const [selected, setSelected] = useState<{ accountId: string; threadId: string } | null>(null);
  const [drafts, setDrafts] = usePersistedDrafts(controller.channel);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const rich = useRef<RichComposerHandle>(null);
  const [richValue, setRichValue] = useState<RichValue>({ html: '', text: '' });
  const header = useRef<HTMLElement>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const listRef = useRef<HTMLElement>(null);
  const [jumpedFrom, setJumpedFrom] = useState<string | null>(null);
  useEffect(() => {
    const onJump = (event: Event) => {
      setJumpedFrom((event as CustomEvent<{ fromId: string }>).detail.fromId);
    };
    window.addEventListener('lumina:jumped-to-reply', onJump);
    return () => window.removeEventListener('lumina:jumped-to-reply', onJump);
  }, []);
  const [editing, setEditing] = useState<{
    accountId: string;
    threadId: string;
    messageId: string;
    text: string;
  } | null>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (editing && !editDialog.current?.open) editDialog.current?.showModal();
  }, [editing]);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const closeCompose = () => setComposeOpen(false);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState('');
  const [uploading, setUploading] = useState(false);
  const menu = useThreadMenu();
  const unread = filters?.unread;
  const strangerTab = controller.strangerTab;
  const groupOnly = filters?.group;
  const mentionOnly = !!filters?.mention;
  // Another account, server or filter is a different list: show it from its top.
  useEffect(() => {
    scrollListToTop(listRef.current);
  }, [accountId, spaceId, tab, unread, groupOnly, mentionOnly]);
  // One pass: account scope, hidden/label, folder, unread and group filters; each thread's pref id is computed once.
  const visible = useMemo(() => {
    const listed: ChannelThread[] = [];
    for (const thread of threads) {
      if (accountId && thread.accountId !== accountId) continue;
      // A server's channels list only inside the server, except under "Được tag", which gathers the tagged ones from every server.
      if (spaceId ? thread.space !== spaceId : thread.space && !mentionOnly) continue;
      if (mentionOnly && !thread.mentioned) continue;
      const id = threadPrefId(thread);
      const pref = prefs?.[id];
      if (isHiddenThread(pref, thread.timestamp) || (matchesLabel && !matchesLabel(id))) continue;
      if (strangerTab && !!thread.stranger !== (tab === 'strangers')) continue;
      if (unread && !isUnreadThread(thread, pref)) continue;
      if (groupOnly && !thread.group) continue;
      listed.push(thread);
    }
    return spaceId ? listed : listed.sort(compareThreads(prefs));
  }, [threads, accountId, spaceId, prefs, matchesLabel, tab, strangerTab, unread, groupOnly, mentionOnly]);
  const stopSelecting = () => {
    setSelecting(false);
    setChecked(new Set());
  };
  const toggleChecked = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    setSelecting(false);
    setChecked(new Set());
  }, [matchesLabel]);
  const threadsByKey = useMemo(
    () => new Map(threads.map((thread) => [messageKey(thread.accountId, thread.id), thread])),
    [threads],
  );
  const current = selected ? threadsByKey.get(messageKey(selected.accountId, selected.threadId)) : undefined;
  // Opening a conversation closes the sign-in card so it never hides that conversation's messages.
  useEffect(() => {
    if (current && connectPanel) onDismissConnect?.();
  }, [current, connectPanel, onDismissConnect]);
  const sendable = current && controller.canSendTo ? controller.canSendTo(current.accountId) : canSend;
  const key = selected ? messageKey(selected.accountId, selected.threadId) : '';
  // The way back only belongs to the conversation it was offered in.
  useEffect(() => {
    setJumpedFrom(null);
  }, [key]);
  const conversation = messages[key] ?? EMPTY_MESSAGES;
  // Messages the service confirmed as unsent in this session (a Lumina-side mark; the service stays the source of truth).
  const [unsent, setUnsent] = useState<ReadonlySet<string>>(new Set());
  const unsentKey = (accountId: string, threadId: string, token: string) =>
    JSON.stringify([accountId, threadId, token]);
  const shownConversation = useMemo(
    () =>
      unsent.size && current
        ? conversation.map((message) =>
            message.reactionToken && unsent.has(unsentKey(current.accountId, current.id, message.reactionToken))
              ? { ...message, recalled: true }
              : message,
          )
        : conversation,
    [conversation, unsent, current],
  );
  const typingLine = (controller.typing?.[key] ?? '').replace(/[.…\s]+$/, '')
    ? `${(controller.typing?.[key] ?? '').replace(/[.…\s]+$/, '')}…`
    : '';
  useThreadAgentContext({
    channel: controller.channel,
    accountId: current?.accountId,
    threadId: current?.id,
    name: current?.name,
    messages: conversation,
    onUseReply: (text) => setDrafts((previous) => ({ ...previous, [key]: text })),
  });
  // Display labels can vary for a single participant. Only explicit group metadata
  // or a distinct sender identity should change the profile and available actions.
  const group = useMemo(
    () => current?.group ?? conversation.some((message) => !!message.senderId && message.senderId !== current?.id),
    [current, conversation],
  );
  const showNames = useMemo(
    () => group || (current?.group == null && hasMultipleSenders(conversation)),
    [group, current?.group, conversation],
  );
  const accountsById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const ownerId = current?.accountId || accountId;
  const backgroundId = ownerId
    ? chatAccount(controller.channel, ownerId, accountsById.get(ownerId)?.backgroundId)
    : undefined;
  function focusComposer() {
    requestAnimationFrame(() => input.current?.focus());
  }
  function startVoiceCall() {
    if (current) void controller.call?.start(current.accountId, current.id, 'voice');
  }
  const profile: Profile | undefined =
    current &&
    (controller.channel === 'messenger' ||
      (controller.channel === 'linkedin' && !group) ||
      (controller.channel === 'discord' && group))
      ? {
          network:
            controller.channel === 'linkedin' ? 'LinkedIn' : controller.channel === 'discord' ? 'Discord' : 'Facebook',
          scope: chatScope(backgroundId, current.id),
          name: current.name,
          image: current.avatar,
          group,
          onChat: sendable && !group ? focusComposer : undefined,
          onCall: !group && controller.call?.canCall(current.accountId) ? startVoiceCall : undefined,
        }
      : undefined;
  const peers = useMemo(
    () =>
      new Map(
        threads
          .filter((thread) => thread.accountId === current?.accountId && !thread.group && thread.id !== current?.id)
          .map((thread) => [thread.id, thread]),
      ),
    [threads, current],
  );
  function openThreadChat(peer: ChannelThread) {
    setSelected({ accountId: peer.accountId, threadId: peer.id });
    void controller.openThread(peer.accountId, peer.id);
  }
  const senderAvatars = useMemo(() => {
    const found = new Map<string, string>();
    for (const message of conversation)
      if (message.avatar) found.set(message.senderId || `name:${message.sender}`, message.avatar);
    return found;
  }, [conversation]);
  function groupMemberProfile(message: ChannelMessage, network: Profile['network']): Profile {
    const peer = message.senderId && isPersonalAccountId(current?.accountId) ? peers.get(message.senderId) : undefined;
    return {
      network,
      name: peer?.name || message.sender || 'Thành viên',
      image: peer?.avatar ?? senderAvatars.get(message.senderId || `name:${message.sender}`),
      memberOf: current?.name,
      onCall:
        peer && controller.call?.canCall(peer.accountId)
          ? () => {
              void controller.call?.start(peer.accountId, peer.id, 'voice');
            }
          : undefined,
      onChat: peer ? () => openThreadChat(peer) : undefined,
    };
  }
  const network = profile?.network;
  // Members are the people seen writing in this chat; a sender the page gave no id for is told apart by name.
  // Rebuilt only when the conversation, peers or controller change, not on every keystroke in the composer.
  const groupMembers = useMemo(() => {
    if (!network || !group) return undefined;
    const members = new Map<string, Profile>();
    for (const message of conversation)
      if (!message.self && (message.senderId || message.sender))
        members.set(message.senderId || `name:${message.sender}`, groupMemberProfile(message, network));
    return members;
  }, [network, group, conversation, current, peers, controller]);
  const senderProfile = (message: ChannelMessage): Profile =>
    group ? groupMemberProfile(message, profile!.network) : profile!;
  if (profile && groupMembers) profile.members = groupMembers;
  const draft = drafts[key] ?? '';
  useLayoutEffect(() => {
    if (header.current) panelRef.current?.onHeight(header.current.offsetHeight);
  });
  function syncPanelWithCurrent() {
    panelRef.current?.onCurrent(current ? { thread: current, messages: conversation, profile } : null);
    return () => panelRef.current?.onCurrent(null);
  }
  useEffect(syncPanelWithCurrent, [current, conversation]);
  function insertText(text: string) {
    if (!selected) return;
    if (controller.richText) {
      rich.current?.insert(text);
      return;
    }
    const el = input.current,
      start = el?.selectionStart ?? draft.length,
      end = el?.selectionEnd ?? draft.length;
    setDrafts((previous) => ({ ...previous, [key]: draft.slice(0, start) + text + draft.slice(end) }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  async function sendFiles(files: File[]) {
    if (!selected || !controller.sendFile || !sendable || uploading) return;
    const { sendable: list, skipped } = planFiles(files);
    setFileError('');
    setUploading(true);
    const problems: string[] = [];
    try {
      for (const file of list) {
        try {
          await inspectFile(file);
          if (!(await controller.sendFile(selected.accountId, selected.threadId, file)))
            problems.push(`Không gửi được ${file.name}.`);
        } catch (error) {
          problems.push(error instanceof Error ? error.message : `Không gửi được ${file.name}.`);
        }
      }
    } finally {
      setUploading(false);
    }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const canAttach = !!current && !!sendable && !!controller.sendFile && !uploading;
  const drop = useFileDrop((files) => void sendFiles(files), canAttach);
  const quote = useChatReply(key, input, draft);
  const bytes = new TextEncoder().encode(quote.text).length;
  const richBytes = useMemo(() => new TextEncoder().encode(richValue.text).length, [richValue.text]);
  useEffect(() => {
    setRichValue({ html: '', text: '' });
  }, [key]);
  useEffect(() => {
    setSelected(null);
    setSelecting(false);
    setChecked(new Set());
  }, [accountId, controller.channel, tab]);
  useEffect(() => {
    if (!focus) return;
    setSelected({ accountId: focus.accountId, threadId: focus.threadId });
    void controller.openThread(focus.accountId, focus.threadId); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  const setActive = controller.setActive;
  useEffect(() => {
    setActive?.(true);
    return () => setActive?.(false);
  }, [setActive]);
  const accountName = (id: string) => accountsById.get(id)?.name || id;
  async function submit() {
    // A message the service can answer natively is answered with its own reply (no "↪ …" text); otherwise the quote is part of the text.
    const replyTo = quote.reply
      ? conversation.find((message) => message.id === quote.reply!.id)?.replyToken
      : undefined;
    const text = controller.richText ? richValue.text : replyTo ? draft : quote.text;
    const html = controller.richText ? richValue.html : undefined;
    const size = new TextEncoder().encode(text).length;
    if (!selected || !(controller.richText ? text : draft).trim() || size > 10000 || sending || !sendable) return;
    setSending(true);
    try {
      if (await controller.send(selected.accountId, selected.threadId, text, html, undefined, replyTo)) {
        quote.cancel();
        if (controller.richText) rich.current?.clear();
        else setDrafts((previous) => (previous[key] === draft ? { ...previous, [key]: '' } : previous));
      }
    } finally {
      setSending(false);
    }
  }
  const empty =
    accounts.length === 0 ? (
      <ConversationEmpty
        icon={CHANNEL_LOGO[controller.channel]}
        title={`Chưa kết nối ${controller.label}`}
        action={
          <button type="button" className={`${ui.button} ${ui.btnPrimaryTone}`} onClick={onAddAccount}>
            Thêm tài khoản {controller.label}
          </button>
        }
      >
        Thêm tài khoản để xem và trả lời tin nhắn tại đây.
      </ConversationEmpty>
    ) : !current ? (
      <ConversationEmpty icon={CHANNEL_LOGO[controller.channel]} title="Chọn một hội thoại">
        Chọn hội thoại bên trái để xem nội dung.
      </ConversationEmpty>
    ) : conversation.length === 0 ? (
      <ConversationEmpty
        title={
          chatEmptyState(
            0,
            controller.isLoadingThread
              ? controller.isLoadingThread(selected!.accountId, selected!.threadId)
              : loadingThread === key,
          ) === 'loading'
            ? 'Đang tải tin nhắn…'
            : 'Chưa có tin nhắn'
        }
        action={controller.restoreForm?.(selected!.accountId)}
      />
    ) : undefined;
  return (
    <>
      <aside
        className="relative flex min-h-0 min-w-0 flex-col border-r border-[#e4e7ec] bg-white dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)"
        aria-label="Danh sách hội thoại"
      >
        {searchSlot}
        {selecting ? (
          <BulkBar
            activeId={current ? threadPrefId(current) : undefined}
            onCloseActive={() => setSelected(null)}
            profiles={visible.map((thread) => ({ ...thread, id: threadPrefId(thread) }))}
            checked={checked}
            onChange={setChecked}
            onDone={stopSelecting}
          />
        ) : filters ? (
          <ThreadFilters
            filters={filters}
            plain={!!spaceId}
            empty={!visible.length}
            select={() => setSelecting(true)}
            unreadIds={visible
              .filter((thread) => isUnreadThread(thread, prefs?.[threadPrefId(thread)]))
              .map(threadPrefId)}
          />
        ) : (
          <div className="m-0 border-b border-[#e6eaf1] bg-[#f8fafc] px-3.5 py-[9px] text-xs leading-[1.45] text-[#475467] dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[70px] flex-1 text-[#667085] dark:text-(--muted)" role="status">
                {status === 'connecting' || connecting
                  ? 'Đang kết nối…'
                  : status === 'error'
                    ? 'Có lỗi'
                    : status === 'connected'
                      ? `${visible.length} hội thoại`
                      : 'Chưa kết nối'}
              </span>
              {controller.ComposeForm && (
                <button
                  type="button"
                  className={`${syncBtn} mr-2.5 disabled:opacity-50`}
                  disabled={accounts.length === 0}
                  onClick={() => setComposeOpen(true)}
                >
                  Soạn thư
                </button>
              )}
              {onPref && (
                <button
                  type="button"
                  className={syncBtn}
                  disabled={visible.length === 0}
                  onClick={() => setSelecting(true)}
                >
                  Chọn
                </button>
              )}
              {controller.channel !== 'messenger' && (
                <button
                  type="button"
                  className={syncBtn}
                  disabled={status === 'connecting' || accounts.length === 0}
                  onClick={() => void controller.refresh()}
                >
                  Làm mới
                </button>
              )}
            </div>
          </div>
        )}
        {filters && (connecting || status === 'connecting') && (
          <p className={listNote} role="status">
            Đang kết nối…
          </p>
        )}
        {error && (
          <p className={listNote} role="alert">
            {error}
          </p>
        )}
        <nav
          ref={listRef}
          aria-label={`Hội thoại ${controller.label}`}
          tabIndex={controller.channel === 'discord' ? 0 : undefined}
          className={'min-h-0 overflow-y-auto dark:bg-(--base) dark:text-(--ink)' + (controller.channel === 'discord' ? ' flex-1 max-[920px]:max-h-[50dvh] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--blue)' : '')}
        >
          {visible.length === 0 && (
            <p className={listNote} role={accountId && accountsById.get(accountId)?.listState === 'error' ? 'alert' : undefined}>
              {accountId && accountsById.get(accountId)?.listState === 'loading'
                ? 'Đang tải hội thoại…'
                : accountId && accountsById.get(accountId)?.listState === 'error'
                  ? 'Không tải được hội thoại. Hãy kiểm tra kết nối Messenger và thử lại.'
                  : accounts.length
                ? unread
                  ? 'Không có hội thoại chưa đọc.'
                  : tab === 'strangers' && controller.strangerTab
                    ? 'Chưa có tin nhắn người lạ.'
                    : 'Chưa có hội thoại.'
                : `Thêm tài khoản ${controller.label} để bắt đầu.`}
            </p>
          )}
          {visible.map((thread, position) => {
            const id = threadPrefId(thread),
              pref = prefs?.[id];
            const active = selected?.threadId === thread.id && selected.accountId === thread.accountId;
            const owner =
              !accountId && accounts.length > 0
                ? { name: accountName(thread.accountId), avatar: accountsById.get(thread.accountId)?.avatar }
                : null;
            const sectionTitle =
              spaceId && thread.section && thread.section !== visible[position - 1]?.section ? thread.section : '';
            return (
              <Fragment key={`${thread.accountId}:${thread.id}`}>
                {sectionTitle && (
                  <p className="m-0 px-4 pt-4 pb-1 text-xs font-semibold tracking-wide text-[#667085] uppercase dark:text-(--muted)">
                    {sectionTitle}
                  </p>
                )}
                <div
                  className={
                    (thread.space ? 'px-2 ' : '') +
                    (thread.depth ? 'ml-7 border-l-2 border-[#d0d5dd] pl-1 dark:border-(--line) ' : '') +
                    'group/thread relative dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)' +
                    (selecting ? ' cursor-pointer [&>button]:pl-10' : '')
                  }
                  onClickCapture={
                    selecting
                      ? (event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          toggleChecked(id);
                        }
                      : undefined
                  }
                  onContextMenu={(event) => {
                    if (!onPref) return;
                    event.preventDefault();
                    menu.open(id, { bottom: event.clientY, right: event.clientX + 190 });
                  }}
                >
                  {selecting && (
                    <input
                      type="checkbox"
                      className="pointer-events-none absolute top-1/2 left-3.5 z-[1] m-0 size-4 -translate-y-1/2 accent-[#175cd3]"
                      checked={checked.has(id)}
                      onChange={() => {}}
                      aria-label={`Chọn ${thread.name}`}
                    />
                  )}
                  <ChannelThreadItem
                    showSpace={!spaceId}
                    thread={thread}
                    pinned={pref?.pinned}
                    scope={chatScope(
                      chatAccount(
                        controller.channel,
                        thread.accountId,
                        accountsById.get(thread.accountId)?.backgroundId,
                      ),
                      thread.id,
                    )}
                    owner={owner}
                    channelLabel={!accountId && accounts.length > 1 ? accountName(thread.accountId) : undefined}
                    selected={active}
                    unread={isUnreadThread(thread, pref)}
                    onMarkRead={
                      onPref
                        ? () => {
                            onPref(id, { unread: false, readAt: Date.now() });
                            controller.markSeen?.(thread.accountId, thread.id);
                          }
                        : undefined
                    }
                    onClick={() => {
                      setComposeOpen(false);
                      openThreadChat(thread);
                    }}
                  />
                  {onPref && !selecting && (
                    <ThreadMoreButton
                      expanded={menu.openId === id}
                      onClick={(event) => menu.toggle(id, event.currentTarget.getBoundingClientRect())}
                    />
                  )}
                  {onPref && menu.openId === id && (
                    <ThreadMenu
                      id={id}
                      pref={{ ...pref, unread: isUnreadThread(thread, pref) }}
                      menu={menu}
                      onPref={(key, patch) => {
                        if (patch.unread === false) {
                          onPref(key, { ...patch, readAt: Date.now() });
                          controller.markSeen?.(thread.accountId, thread.id);
                        } else onPref(key, patch);
                      }}
                      onHidden={() => {
                        if (active) setSelected(null);
                      }}
                      onManageLabels={onManageLabels}
                    />
                  )}
                </div>
              </Fragment>
            );
          })}
        </nav>
      </aside>
      <div
        data-inbox-main
        className="@container relative flex min-h-0 min-w-0 flex-col border-r border-[#e6eaf1] bg-[#eaedf0] max-[920px]:min-h-[450px] dark:bg-(--base) dark:text-(--ink)"
        {...drop.props}
      >
        {drop.over && (
          <div
            className="pointer-events-none absolute inset-0 z-40 grid content-center justify-items-center gap-1 rounded-[inherit] border-2 border-dashed border-[#0068ff] bg-[rgb(234_242_255/92%)] text-[#175cd3]"
            aria-hidden="true"
          >
            <span className="text-base font-bold">Thả tệp để gửi</span>
            <small className="text-xs text-[#475467]">
              {FILE_TYPES_HINT} {FILE_DROP_HINT}
            </small>
          </div>
        )}
        {shouldShowConnectPanel({ hasConversation: Boolean(current), hasPanel: Boolean(connectPanel) }) ? (
          <div className={connectPanelLayout}>{connectPanel}</div>
        ) : composeOpen && controller.ComposeForm ? (
          <section
            className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-white dark:bg-(--surface) dark:text-(--ink)"
            aria-label="Thư mới"
          >
            <header className="flex items-center justify-between border-b border-[#e4e7ec] px-6 py-3.5 dark:border-(--line) dark:bg-(--surface)">
              <h2 className="m-0 text-lg text-[#101828] dark:text-(--ink)">Thư mới</h2>
              <button type="button" className={`${ui.button} ${ui.buttonSecondary}`} onClick={closeCompose}>
                Đóng
              </button>
            </header>
            <controller.ComposeForm
              accountId={accountId}
              onDone={closeCompose}
              onCancel={closeCompose}
              onAddAccount={
                onAddAccount
                  ? () => {
                      closeCompose();
                      onAddAccount();
                    }
                  : undefined
              }
            />
          </section>
        ) : (
          <>
            <ConversationChatHeader
              prefs={prefs}
              onPref={onPref}
              backgroundId={backgroundId}
              aiAccounts={
                controller.channel === 'mail'
                  ? undefined
                  : accounts.flatMap((item) => {
                      const id = chatAccount(controller.channel, item.id, item.backgroundId);
                      return id ? [{ id, name: item.name || item.id }] : [];
                    })
              }
              labelKey={current && controller.channel !== 'mail' ? threadPrefId(current) : undefined}
              manageLabels={onManageLabels}
              replySettings={
                current && backgroundId
                  ? {
                      thread: current.id,
                      messages: conversation,
                      blocked: !sendable || sending || uploading || !!draft || !!quote.reply,
                      draft: (text) => setDrafts((prev) => (prev[key] ? prev : { ...prev, [key]: text })),
                      send: (text) => controller.send(current.accountId, current.id, text, undefined, true),
                    }
                  : undefined
              }
              headerRef={header}
              thread={current}
              profile={profile}
              subtitle={current ? `${controller.label} · ${accountName(current.accountId)}` : controller.label}
              onPopout={
                current && controller.channel === 'messenger'
                  ? () => {
                      setMainOpenChat(null);
                      openPopupChat({
                        key: `messenger:${current.accountId}:${current.id}`,
                        channel: 'messenger',
                        name: current.name,
                        avatar: current.avatar,
                        threadId: current.id,
                        accountId: current.accountId,
                        group,
                      });
                      setSelected(null);
                    }
                  : undefined
              }
              open={!!panel?.open}
              onToggle={panel?.onToggle}
              onCall={
                current && controller.call?.canCall(current.accountId)
                  ? (kind) => {
                      void controller.call?.start(current.accountId, current.id, kind);
                    }
                  : undefined
              }
            />
            {controller.channel === 'mail' && current && !empty ? (
              <MailReader
                thread={current}
                messages={conversation}
                accountName={accountName(current.accountId)}
                onReply={() => (controller.richText ? rich.current?.focus() : input.current?.focus())}
              />
            ) : (
              <ConversationChatArea
                backgroundId={backgroundId}
                backgroundThread={current?.id}
                reactionScope={
                  controller.channel === 'messenger' && current && isPersonalAccountId(current.accountId)
                    ? { channel: 'messenger', account: current.accountId, threadId: current.id, group: false }
                    : undefined
                }
                messages={shownConversation}
                resetKey={key}
                empty={empty}
                showSenderNames={showNames}
                isMedia={(message) => !!message.image && !message.text.trim()}
                renderAvatar={(message) =>
                  profile ? (
                    <ProfileAvatar profile={senderProfile(message)} />
                  ) : (
                    <ConversationAvatar
                      name={message.sender || current?.name || ''}
                      image={group ? undefined : current?.avatar}
                    />
                  )
                }
                renderBody={(message: ChannelMessage) => {
                  const download = current && controller.fileDownload?.(current.accountId, current.id, message);
                  return <ChannelMessageBody message={message} brightText={controller.channel === 'discord'} textFileCards={controller.channel !== 'mail'} onDownloadFile={download ? async () => { const path = await download(); showChatNotice(`Đã tải về: ${path}`); } : undefined} />;
                }}
                canReply={!!sendable && !controller.richText}
                onReply={quote.start}
                downloadOf={(message) => {
                  if (message.image) return () => saveImage(message.image as string);
                  const save = current && controller.fileDownload?.(current.accountId, current.id, message);
                  return save
                    ? () =>
                        save().then(
                          (path) => showChatNotice(`Đã tải về: ${path}`),
                          (error: unknown) =>
                            showChatNotice(error instanceof Error ? error.message : 'Không tải được tệp.'),
                        )
                    : null;
                }}
                copyOf={messageCopy}
                reactionsOf={(message) =>
                  current && controller.react && message.id && !message.delivery
                    ? {
                        emoji: QUICK_REACTIONS,
                        pick: (emoji) => {
                          void controller.react?.(current.accountId, current.id, message.id, emoji);
                        },
                      }
                    : null
                }
                ownActionsOf={(message) => {
                  const recaller = controller.recall;
                  if (
                    recaller &&
                    message.self &&
                    current &&
                    !message.delivery &&
                    !message.recalled &&
                    message.reactionToken &&
                    recaller.canRecall(current.accountId, current.id, message)
                  ) {
                    const { accountId, id } = current;
                    const token = message.reactionToken;
                    return {
                      recallNote: recaller.note,
                      recall: () =>
                        void recaller.run(accountId, id, message).then((error) => {
                          if (error) showChatNotice(error);
                          else setUnsent((old) => new Set(old).add(unsentKey(accountId, id, token)));
                        }),
                    };
                  }
                  if (
                    !message.self ||
                    !current ||
                    message.delivery ||
                    message.recalled ||
                    !controller.editMessage ||
                    !controller.deleteMessage
                  )
                    return null;
                  const { accountId, id } = current;
                  return {
                    edit: () => setEditing({ accountId, threadId: id, messageId: message.id, text: message.text }),
                    recallNote: 'Tin sẽ bị xóa với mọi người trên Discord.',
                    recall: () =>
                      void controller.deleteMessage?.(accountId, id, message.id).then((done) => {
                        if (done === false) showChatNotice('Không thu hồi được. Thử lại sau.');
                      }),
                  };
                }}
                typeLabel={(message) =>
                  message.html
                    ? 'Email'
                    : message.kind === 'image'
                      ? 'Ảnh'
                      : message.kind === 'file'
                        ? 'Tệp'
                        : 'Tin nhắn văn bản'
                }
              />
            )}
            {editing && (
              <dialog
                ref={editDialog}
                className={ui.dialog}
                aria-label="Sửa tin nhắn"
                onCancel={(event) => {
                  event.preventDefault();
                  setEditing(null);
                  editDialog.current?.close();
                }}
              >
                <h2>Sửa tin nhắn</h2>
                <form
                  className={ui.dialogForm}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const body = editing.text.trim();
                    if (!body) return;
                    void controller.editMessage?.(editing.accountId, editing.threadId, editing.messageId, body);
                    setEditing(null);
                    editDialog.current?.close();
                  }}
                >
                  <label htmlFor="edit-message-text">Nội dung mới (một dòng, sửa trên chính Discord)</label>
                  <textarea
                    id="edit-message-text"
                    className={`${ui.input} min-h-20 py-2`}
                    rows={3}
                    value={editing.text}
                    maxLength={2000}
                    autoFocus
                    onChange={(event) => setEditing({ ...editing, text: event.target.value.replace(/\s*\n\s*/g, ' ') })}
                  />
                  <div className={ui.dialogActions}>
                    <button
                      type="button"
                      className={ui.btnSecondary}
                      onClick={() => {
                        setEditing(null);
                        editDialog.current?.close();
                      }}
                    >
                      Hủy
                    </button>
                    <button type="submit" className={ui.btnPrimary} disabled={!editing.text.trim()}>
                      Lưu
                    </button>
                  </div>
                </form>
              </dialog>
            )}
            {jumpedFrom && (
              <div
                className="flex items-center justify-between gap-3 border-t border-[#e4e7ec] bg-white px-6 py-2 text-sm dark:border-(--line) dark:bg-(--surface)"
                role="status"
              >
                <span>Bạn đang xem một tin được trả lời.</span>
                <button
                  type="button"
                  className={`${ui.btnPrimary} min-h-9! px-3.5! text-sm!`}
                  onClick={() => {
                    const row = document.querySelector(
                      `[data-bubble-row][data-message-id="${CSS.escape(jumpedFrom)}"]`,
                    );
                    if (row) {
                      row.scrollIntoView({ block: 'center' });
                      flashRow(row);
                    }
                    setJumpedFrom(null);
                  }}
                >
                  Quay lại tin trả lời
                </button>
              </div>
            )}
            {typingLine && (
              <div
                className="flex items-center gap-2 px-6 py-1 text-xs text-[#667085] dark:text-(--muted)"
                role="status"
                aria-live="polite"
              >
                <span className="flex gap-0.5" aria-hidden="true">
                  {[0, 150, 300].map((delay) => (
                    <i
                      key={delay}
                      className="size-1.5 animate-bounce rounded-full bg-current"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </span>
                <span>{typingLine}</span>
              </div>
            )}
            {controller.richText ? (
              <RichTextComposer
                key={key}
                ref={rich}
                placeholder={
                  !current
                    ? 'Chọn hội thoại để nhập tin nhắn'
                    : sendable
                      ? 'Trả lời…'
                      : 'Không thể gửi trong hội thoại này'
                }
                hint={
                  richBytes > 10000
                    ? 'Tin nhắn vượt giới hạn 10.000 byte.'
                    : !sendable && current
                      ? (composeHint ?? null)
                      : null
                }
                disabled={!current || !sendable}
                canSend={!!current && !!sendable && !sending && !!richValue.text && richBytes <= 10000}
                sending={sending}
                overLimit={richBytes > 10000}
                onChange={setRichValue}
                onSubmit={() => void submit()}
                onPasteFiles={canAttach ? (files) => void sendFiles(files) : undefined}
                toolbar={
                  <ChatInputTools
                    disabled={!current || !sendable}
                    attachDisabled={!canAttach}
                    attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'}
                    onInsert={insertText}
                    onAttach={() => fileInput.current?.click()}
                  />
                }
              />
            ) : (
              <ConversationChatInput
                aiContext={makeVeyraThreadContext({ channel: controller.channel, accountId: current?.accountId, threadId: current?.id, name: current?.name, messages: conversation })}
                media={() => conversation.map((message) => message.image)}
                accountKey={backgroundId}
                threadKey={current?.id}
                draft={draft}
                onDraftChange={(value) => setDrafts((previous) => ({ ...previous, [key]: value }))}
                onSubmit={() => void submit()}
                inputRef={input}
                inputId={`channel-input-${controller.channel}`}
                hintId={`channel-hint-${controller.channel}`}
                placeholder={
                  !current
                    ? 'Chọn hội thoại để nhập tin nhắn'
                    : sendable
                      ? 'Nhập tin nhắn…'
                      : 'Không thể gửi trong hội thoại này'
                }
                hint={
                  bytes > 10000
                    ? 'Tin nhắn vượt giới hạn 10.000 byte.'
                    : !sendable && current
                      ? (composeHint ?? null)
                      : null
                }
                disabled={!current || !sendable}
                canSend={!!current && !!sendable && !sending && !!draft.trim() && bytes <= 10000}
                sending={sending}
                overLimit={bytes > 10000}
                maxLength={10000}
                reply={quote.reply}
                onCancelReply={quote.cancel}
                onPasteFiles={canAttach ? (files) => void sendFiles(files) : undefined}
                toolbar={
                  <ChatInputTools
                    disabled={!current || !sendable}
                    attachDisabled={!canAttach}
                    attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'}
                    onInsert={insertText}
                    onAttach={() => fileInput.current?.click()}
                  />
                }
              />
            )}
            {fileError && (
              <div role="alert">
                {fileError}{' '}
                <button type="button" onClick={() => setFileError('')}>
                  Đóng
                </button>
              </div>
            )}
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={CHAT_ACCEPT}
              hidden
              aria-label="Chọn tệp để gửi"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                event.target.value = '';
                if (picked.length) void sendFiles(picked);
              }}
            />
          </>
        )}
      </div>
    </>
  );
}
