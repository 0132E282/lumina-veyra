import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { ThreadFilters, type ListFilters } from '@/features/inbox/ThreadFilters';
import { chatScope, chatAccount } from '@/features/inbox/ChatOrganizer';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { useChatReply } from '@/features/inbox/useChatReply';
import type { MessageFolder } from '@/features/inbox/MessageFolders';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { ConversationEmpty } from '@/features/inbox/ConversationEmpty';
import { CHAT_ACCEPT, FILE_DROP_HINT, FILE_TYPES_HINT, inspectFile, planFiles, skippedNote } from '@/features/inbox/chat-file';
import { messageCopy, saveImage } from '@/features/inbox/clipboard';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { hasMultipleSenders, compareThreads, isHiddenThread, isUnreadThread, messageKey, threadPrefId, type ChannelController, type ChannelMessage, type ChannelThread, type ThreadPref } from '@/features/inbox/channel';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { MailReader } from '@/features/inbox/MailReader';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import { openPopupChat } from '@/features/inbox/popup-chats';
import { ConversationChatHeader } from '@/features/inbox/ChatHeaderTools';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { RichTextComposer, type RichComposerHandle, type RichValue } from '@/features/inbox/RichTextComposer';
import { BulkBar } from '@/features/inbox/BulkBar';
import { ThreadMenu, ThreadMoreButton, useThreadMenu } from '@/features/inbox/ThreadMenu';

const EMPTY_MESSAGES: ChannelMessage[] = [];
/** Wiring for the info panel the inbox shell draws next to the chat (same panel as Zalo). */
export type ChatPanel = { open: boolean; onToggle: () => void; onHeight: (height: number) => void; onCurrent: (current: { profile?: Profile; thread: ChannelThread; messages: ChannelMessage[] } | null) => void };

// Thread list + chat for any channel that implements ChannelController. Renders two grid children
// (list, main) so it can replace the Zalo list/main inside the inbox shell.
const CHANNEL_LOGO: Record<string, string> = { messenger: '/brand-icons/messenger.svg', mail: '/brand-icons/gmail.png', linkedin: '/brand-icons/linkedin.png' };
export function ChannelInbox({ filters, controller, folder: tab = 'messages', accountId, connecting, onAddAccount, focus, panel, prefs, onPref, onManageLabels, matchesLabel, searchSlot }: { filters?: ListFilters; controller: ChannelController; folder?: MessageFolder; accountId: string | null; connecting: boolean; onAddAccount: () => void; /** Opens this conversation when it changes (used by the all-channels list). */ focus?: { accountId: string; threadId: string; nonce: number } | null; panel?: ChatPanel; prefs?: Record<string, ThreadPref>; onPref?: (id: string, patch: ThreadPref) => void; onManageLabels?: () => void; matchesLabel?: (id: string) => boolean; /** Rendered at the top of the list (the unified search box and its results). */ searchSlot?: ReactNode }) {
  const { threads, messages, accounts, status, error, canSend, composeHint, loadingThread } = controller;
  const [selected, setSelected] = useState<{ accountId: string; threadId: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const rich = useRef<RichComposerHandle>(null);
  const [richValue, setRichValue] = useState<RichValue>({ html: '', text: '' });
  const header = useRef<HTMLElement>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const closeCompose = () => setComposeOpen(false);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState('');
  const [uploading, setUploading] = useState(false);
  const menu = useThreadMenu();
  const inScope = useMemo(() => threads.filter((thread) => (!accountId || thread.accountId === accountId) && !isHiddenThread(prefs?.[threadPrefId(thread)], thread.timestamp) && (!matchesLabel || matchesLabel(threadPrefId(thread)))), [threads, accountId, prefs, matchesLabel]);
  const unread = filters?.unread;
  const visible = useMemo(() => inScope.filter(thread =>
    (!controller.strangerTab || !!thread.stranger === (tab === 'strangers')) &&
    (!unread || isUnreadThread(thread, prefs?.[threadPrefId(thread)]))
  ).sort(compareThreads(prefs)), [inScope, tab, controller.strangerTab, prefs, unread]);
  const stopSelecting = () => { setSelecting(false); setChecked(new Set()); };
  const toggleChecked = (id: string) => setChecked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  useEffect(() => {
    setSelecting(false);
    setChecked(new Set());
  }, [matchesLabel]);
  const current = selected ? threads.find((thread) => thread.id === selected.threadId && thread.accountId === selected.accountId) : undefined;
  const sendable = current && controller.canSendTo ? controller.canSendTo(current.accountId) : canSend;
  const key = selected ? messageKey(selected.accountId, selected.threadId) : '';
  const conversation = messages[key] ?? EMPTY_MESSAGES;
  useThreadAgentContext({ channel: controller.channel, accountId: current?.accountId, threadId: current?.id, name: current?.name, messages: conversation });
  // Display labels can vary for a single participant. Only explicit group metadata
  // or a distinct sender identity should change the profile and available actions.
  const group = useMemo(() => current?.group ?? conversation.some(m => !!m.senderId && m.senderId !== current?.id), [current, conversation]);
  const showNames = useMemo(() => group || (current?.group == null && hasMultipleSenders(conversation)), [group, current?.group, conversation]);
  const accountsById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);
  const ownerId = current?.accountId || accountId;
  const backgroundId = ownerId ? chatAccount(controller.channel, ownerId, accountsById.get(ownerId)?.backgroundId) : undefined;
  const profile: Profile | undefined = current && (controller.channel === 'messenger' || (controller.channel === 'linkedin' && !group))
    ? { network: controller.channel === 'linkedin' ? 'LinkedIn' : 'Facebook', scope: chatScope(backgroundId, current.id), name: current.name, image: current.avatar, group,
      onChat: sendable && !group ? () => requestAnimationFrame(() => input.current?.focus()) : undefined,
      onCall: !group && controller.call?.canCall(current.accountId) ? () => { void controller.call?.start(current.accountId, current.id, 'voice'); } : undefined,
    } : undefined;
  const peers = useMemo(() => new Map(threads.filter(t => t.accountId === current?.accountId && !t.group && t.id !== current?.id)
    .map(t => [t.id, t])), [threads, current]);
  function senderProfile(m: ChannelMessage): Profile {
    if (!group) return profile!;
    const peer = m.senderId && current?.accountId === 'personal' ? peers.get(m.senderId) : undefined;
    return { network: 'Facebook', name: peer?.name || m.sender || 'Thành viên', image: peer?.avatar,
      memberOf: current?.name,
      onCall: peer && controller.call?.canCall(peer.accountId) ? () => { void controller.call?.start(peer.accountId, peer.id, 'voice'); } : undefined,
      onChat: peer ? () => {
        setSelected({ accountId: peer.accountId, threadId: peer.id });
        void controller.openThread(peer.accountId, peer.id);
      } : undefined };
  }
  if (profile && group) {
    profile.members = new Map();
    for (const m of conversation) if (!m.self && m.senderId) profile.members.set(m.senderId, senderProfile(m));
  }
  const draft = drafts[key] ?? '';
  useLayoutEffect(() => { if (header.current) panelRef.current?.onHeight(header.current.offsetHeight); });
  useEffect(() => { panelRef.current?.onCurrent(current ? { thread: current, messages: conversation, profile } : null); return () => panelRef.current?.onCurrent(null); }, [current, conversation]);
  function insertText(text: string) {
    if (!selected) return;
    if (controller.richText) { rich.current?.insert(text); return; }
    const el = input.current, start = el?.selectionStart ?? draft.length, end = el?.selectionEnd ?? draft.length;
    setDrafts((previous) => ({ ...previous, [key]: draft.slice(0, start) + text + draft.slice(end) }));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + text.length, start + text.length); });
  }
  async function sendFiles(files: File[]) {
    if (!selected || !controller.sendFile || !sendable || uploading) return;
    const { sendable: list, skipped } = planFiles(files);
    setFileError(''); setUploading(true);
    const problems: string[] = [];
    try {
      for (const file of list) {
        try { await inspectFile(file); if (!(await controller.sendFile(selected.accountId, selected.threadId, file))) problems.push(`Không gửi được ${file.name}.`); }
        catch (e) { problems.push(e instanceof Error ? e.message : `Không gửi được ${file.name}.`); }
      }
    } finally { setUploading(false); }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const canAttach = !!current && !!sendable && !!controller.sendFile && !uploading;
  const drop = useFileDrop((files) => void sendFiles(files), canAttach);
  const quote = useChatReply(key, input, draft);
  const bytes = new TextEncoder().encode(quote.text).length;
  const richBytes = useMemo(() => new TextEncoder().encode(richValue.text).length, [richValue.text]);
  useEffect(() => { setRichValue({ html: '', text: '' }); }, [key]);
  useEffect(() => { setSelected(null); setSelecting(false); setChecked(new Set()); }, [accountId, controller.channel, tab]);
  useEffect(() => { if (!focus) return; setSelected({ accountId: focus.accountId, threadId: focus.threadId }); void controller.openThread(focus.accountId, focus.threadId); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  const setActive = controller.setActive;
  useEffect(() => { setActive?.(true); return () => setActive?.(false); }, [setActive]);
  const accountName = (id: string) => accountsById.get(id)?.name || id;
  async function submit() {
    const text = controller.richText ? richValue.text : quote.text;
    const html = controller.richText ? richValue.html : undefined;
    const size = new TextEncoder().encode(text).length;
    if (!selected || !(controller.richText ? text : draft).trim() || size > 10000 || sending || !sendable) return;
    setSending(true);
    try {
      if (await controller.send(selected.accountId, selected.threadId, text, html)) {
        quote.cancel();
        if (controller.richText) rich.current?.clear();
        else setDrafts((previous) => previous[key] === draft ? { ...previous, [key]: '' } : previous);
      }
    } finally { setSending(false); }
  }
  const empty = accounts.length === 0
    ? <ConversationEmpty icon={CHANNEL_LOGO[controller.channel]} title={`Chưa kết nối ${controller.label}`} action={<button type="button" className="button button-primary" onClick={onAddAccount}>Thêm tài khoản {controller.label}</button>}>Thêm tài khoản để xem và trả lời tin nhắn tại đây.</ConversationEmpty>
    : !current ? <ConversationEmpty icon={CHANNEL_LOGO[controller.channel]} title="Chọn một hội thoại">Chọn hội thoại bên trái để xem nội dung.</ConversationEmpty>
    : conversation.length === 0 ? <ConversationEmpty title={loadingThread === key ? 'Đang tải tin nhắn…' : 'Chưa có tin nhắn'} /> : undefined;
  return <>
    <aside className="inbox-list" aria-label="Danh sách hội thoại">
      {searchSlot}
      {selecting
        ? <BulkBar activeId={current ? threadPrefId(current) : undefined} onCloseActive={() => setSelected(null)} profiles={visible.map(thread => ({ ...thread, id: threadPrefId(thread) }))} checked={checked} onChange={setChecked} onDone={stopSelecting} />
        : filters ? <ThreadFilters filters={filters} empty={!visible.length} select={() => setSelecting(true)}
          unreadIds={visible.filter(t => isUnreadThread(t, prefs?.[threadPrefId(t)])).map(threadPrefId)} />
        : <div className="inbox-sync-status"><div className="inbox-sync-summary">
        <span role="status">{status === 'connecting' || connecting ? 'Đang kết nối…' : status === 'error' ? 'Có lỗi' : status === 'connected' ? `${visible.length} hội thoại` : 'Chưa kết nối'}</span>
        {controller.ComposeForm && <button type="button" className="inbox-compose" disabled={accounts.length === 0} onClick={() => setComposeOpen(true)}>Soạn thư</button>}
        {onPref && <button type="button" disabled={visible.length === 0} onClick={() => setSelecting(true)}>Chọn</button>}
        {controller.channel !== 'messenger' && <button type="button" disabled={status === 'connecting' || accounts.length === 0} onClick={() => void controller.refresh()}>Làm mới</button>}
      </div></div>}
      {filters && (connecting || status === 'connecting') && <p className="inbox-list-note" role="status">Đang kết nối…</p>}
      {error && <p className="inbox-list-note" role="alert">{error}</p>}
      <nav aria-label={`Hội thoại ${controller.label}`} className="inbox-threads">
        {visible.length === 0 && <p className="inbox-list-note">{accounts.length ? (unread ? 'Không có hội thoại chưa đọc.' : tab === 'strangers' && controller.strangerTab ? 'Chưa có tin nhắn người lạ.' : 'Chưa có hội thoại.') : `Thêm tài khoản ${controller.label} để bắt đầu.`}</p>}
        {visible.map((thread) => {
          const id = threadPrefId(thread), pref = prefs?.[id];
          const active = selected?.threadId === thread.id && selected.accountId === thread.accountId;
          const owner = !accountId && accounts.length > 0 ? { name: accountName(thread.accountId), avatar: accountsById.get(thread.accountId)?.avatar } : null;
          return <div key={`${thread.accountId}:${thread.id}`} className={'inbox-thread-row' + (selecting ? ' selecting' : '')} onClickCapture={selecting ? (event) => { event.preventDefault(); event.stopPropagation(); toggleChecked(id); } : undefined} onContextMenu={(event) => { if (!onPref) return; event.preventDefault(); menu.open(id, { bottom: event.clientY, right: event.clientX + 190 }); }}>
            {selecting && <input type="checkbox" className="inbox-thread-check" checked={checked.has(id)} onChange={() => {}} aria-label={`Chọn ${thread.name}`} />}
            <ChannelThreadItem thread={thread} pinned={pref?.pinned} scope={chatScope(chatAccount(controller.channel, thread.accountId, accountsById.get(thread.accountId)?.backgroundId), thread.id)} owner={owner} channelLabel={!accountId && accounts.length > 1 ? accountName(thread.accountId) : undefined} selected={active} unread={isUnreadThread(thread, pref)} onMarkRead={onPref ? () => { onPref(id, { unread: false, readAt: Date.now() }); controller.markSeen?.(thread.accountId, thread.id); } : undefined} onClick={() => { setComposeOpen(false); setSelected({ accountId: thread.accountId, threadId: thread.id }); void controller.openThread(thread.accountId, thread.id); }} />
            {onPref && !selecting && <ThreadMoreButton expanded={menu.openId === id} onClick={(event) => menu.toggle(id, event.currentTarget.getBoundingClientRect())} />}
            {onPref && menu.openId === id && <ThreadMenu id={id} pref={{ ...pref, unread: isUnreadThread(thread, pref) }} menu={menu} onPref={(key, patch) => {
              if (patch.unread === false) {
                onPref(key, { ...patch, readAt: Date.now() });
                controller.markSeen?.(thread.accountId, thread.id);
              } else onPref(key, patch);
            }} onHidden={() => { if (active) setSelected(null); }} onManageLabels={onManageLabels} />}
          </div>;
        })}
      </nav>
    </aside>
    <div className="inbox-main" {...drop.props}>
      {drop.over && <div className="chat-drop-overlay" aria-hidden="true"><span>Thả tệp để gửi</span><small>{FILE_TYPES_HINT} {FILE_DROP_HINT}</small></div>}
      {composeOpen && controller.ComposeForm
        ? <section className="mail-compose-pane" aria-label="Thư mới">
            <header className="mail-compose-pane-header"><h2>Thư mới</h2><button type="button" className="chat-secondary-button" onClick={closeCompose}>Đóng</button></header>
            <controller.ComposeForm accountId={accountId} onDone={closeCompose} onCancel={closeCompose} onAddAccount={onAddAccount ? () => { closeCompose(); onAddAccount(); } : undefined} />
          </section>
        : <>
      <ConversationChatHeader prefs={prefs} onPref={onPref} backgroundId={backgroundId} labelKey={current && controller.channel !== 'mail' ? threadPrefId(current) : undefined} manageLabels={onManageLabels}
        replySettings={current && backgroundId ? {
          thread: current.id, messages: conversation,
          blocked: !sendable || sending || uploading || !!draft || !!quote.reply,
          draft: text => setDrafts(prev => prev[key] ? prev : { ...prev, [key]: text }),
          send: text => controller.send(current.accountId, current.id, text, undefined, true),
        } : undefined}
        headerRef={header} thread={current} profile={profile}
        subtitle={current ? `${controller.label} · ${accountName(current.accountId)}` : controller.label}
        onPopout={current && controller.channel === 'messenger' ? () => openPopupChat({ key: `messenger:${current.accountId}:${current.id}`, channel: 'messenger', name: current.name, avatar: current.avatar, threadId: current.id, accountId: current.accountId, group }) : undefined}
        open={!!panel?.open} onToggle={panel?.onToggle} onCall={current && controller.call?.canCall(current.accountId) ? (kind) => { void controller.call?.start(current.accountId, current.id, kind); } : undefined}
      />
      {controller.channel === 'mail' && current && !empty
        ? <MailReader thread={current} messages={conversation} accountName={accountName(current.accountId)} onReply={() => (controller.richText ? rich.current?.focus() : input.current?.focus())} />
        : <ConversationChatArea backgroundId={backgroundId} backgroundThread={current?.id}
        reactionScope={controller.channel === 'messenger' && current?.accountId === 'personal' ? { channel: 'messenger', account: current.accountId, threadId: current.id, group: false } : undefined}
        messages={conversation}
        resetKey={key}
        empty={empty}
        showSenderNames={showNames}
        isMedia={(m) => !!m.image && !m.text.trim()}
        renderAvatar={(m) => profile ? <ProfileAvatar profile={senderProfile(m)} /> : <ConversationAvatar name={m.sender || current?.name || ''} image={group ? undefined : current?.avatar} />}
        renderBody={(m: ChannelMessage) => <ChannelMessageBody message={m} />}
        canReply={!!sendable && !controller.richText}
        onReply={quote.start}
        downloadOf={(m) => m.image ? () => saveImage(m.image as string) : null}
        copyOf={messageCopy}
        typeLabel={(m) => m.html ? 'Email' : m.kind === 'image' ? 'Ảnh' : m.kind === 'file' ? 'Tệp' : 'Tin nhắn văn bản'}
      />
      }
      {controller.richText
        ? <RichTextComposer key={key} ref={rich}
            placeholder={!current ? 'Chọn hội thoại để nhập tin nhắn' : sendable ? 'Trả lời…' : 'Không thể gửi trong hội thoại này'}
            hint={richBytes > 10000 ? 'Tin nhắn vượt giới hạn 10.000 byte.' : !sendable && current ? composeHint ?? null : null}
            disabled={!current || !sendable} canSend={!!current && !!sendable && !sending && !!richValue.text && richBytes <= 10000} sending={sending} overLimit={richBytes > 10000}
            onChange={setRichValue} onSubmit={() => void submit()} onPasteFiles={canAttach ? (files) => void sendFiles(files) : undefined}
            toolbar={<ChatInputTools disabled={!current || !sendable} attachDisabled={!canAttach} attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'} onInsert={insertText} onAttach={() => fileInput.current?.click()} />}
          />
        : <ConversationChatInput media={()=>conversation.map(m=>m.image)} accountKey={backgroundId} threadKey={current?.id}
        draft={draft}
        onDraftChange={(value) => setDrafts((previous) => ({ ...previous, [key]: value }))}
        onSubmit={() => void submit()}
        inputRef={input}
        inputId={`channel-input-${controller.channel}`}
        hintId={`channel-hint-${controller.channel}`}
        placeholder={!current ? 'Chọn hội thoại để nhập tin nhắn' : sendable ? 'Nhập tin nhắn…' : 'Không thể gửi trong hội thoại này'}
        hint={bytes > 10000 ? 'Tin nhắn vượt giới hạn 10.000 byte.' : !sendable && current ? composeHint ?? null : null}
        disabled={!current || !sendable}
        canSend={!!current && !!sendable && !sending && !!draft.trim() && bytes <= 10000}
        sending={sending}
        overLimit={bytes > 10000}
        maxLength={10000}
        reply={quote.reply}
        onCancelReply={quote.cancel}
        onPasteFiles={canAttach ? (files) => void sendFiles(files) : undefined}
        toolbar={<ChatInputTools disabled={!current || !sendable} attachDisabled={!canAttach} attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'} onInsert={insertText} onAttach={() => fileInput.current?.click()} />}
      />
      }
      {fileError && <div className="inbox-chat-status" role="alert">{fileError} <button type="button" onClick={() => setFileError('')}>Đóng</button></div>}
      <input ref={fileInput} type="file" multiple accept={CHAT_ACCEPT} hidden aria-label="Chọn tệp để gửi" onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ''; if (picked.length) void sendFiles(picked); }} />
        </>}
    </div>
  </>;
}
