import { ChatName, chatScope } from '@/features/inbox/ChatOrganizer';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { messageCopy } from '@/features/inbox/clipboard';
import { useChatReply } from '@/features/inbox/useChatReply';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useMessengerController } from '@/features/messenger/useMessengerController';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { CHAT_ACCEPT, FILE_DROP_HINT, FILE_TYPES_HINT, inspectFile, planFiles, skippedNote } from '@/features/inbox/chat-file';
import { hasMultipleSenders, messageKey, type ChannelController } from '@/features/inbox/channel';
import { openPopupChat, closePopupChat, markPopupSeen, togglePopupChat, type PopupChat } from '@/features/inbox/popup-chats';
import { useFileDrop } from '@/features/inbox/useFileDrop';

const NO_MESSAGES: never[] = [];

// Mini chat windows and bubbles of the non-Zalo channels. Only mounted while one of them is open, so the channel is
// not polled for nothing.
export function ChannelPopupHost({ chats }: { chats: PopupChat[] }) {
  const controller = useMessengerController();
  const expanded = chats.filter((chat) => !chat.minimized);
  const minimized = chats.filter((chat) => chat.minimized);
  return <>
    <div className="chat-dock-windows">{expanded.map((chat) => <ChannelPopupWindow key={chat.key} chat={chat} controller={controller} />)}</div>
    {minimized.length > 0 && <div className="chat-dock-bubbles">{minimized.map((chat) => {
      const thread = controller.threads.find((t) => t.id === chat.threadId && t.accountId === chat.accountId);
      return <div className="chat-dock-bubble" key={chat.key}>
        <button type="button" className="chat-dock-bubble-open" title={chat.name} aria-label={`Mở chat với ${chat.name}${thread?.unread ? ', có tin chưa đọc' : ''}`} onClick={() => togglePopupChat(chat.key)}>
          <ConversationAvatar name={chat.name} image={thread?.avatar ?? chat.avatar} />{thread?.unread && <span className="chat-dock-bubble-badge">•</span>}
        </button>
        <button type="button" className="chat-dock-bubble-close" aria-label={`Đóng chat với ${chat.name}`} onClick={() => closePopupChat(chat.key)}><Icon name="close" size={12} /></button>
      </div>;
    })}</div>}
  </>;
}

function ChannelPopupWindow({ chat, controller }: { chat: PopupChat; controller: ChannelController }) {
  const accountId = chat.accountId ?? '';
  const backgroundId = accountId === 'personal' ? controller.accounts.find(a => a.id === accountId)?.backgroundId : 'messenger:' + accountId;
  const thread = controller.threads.find(t => t.accountId === accountId && t.id === chat.threadId);
  const avatar = thread?.avatar ?? chat.avatar;
  const messages = controller.messages[messageKey(accountId, chat.threadId)] ?? NO_MESSAGES;
  const group = thread?.group ?? (chat.group || messages.some(m => !!m.senderId && m.senderId !== chat.threadId));
  const profile: Profile = { network: 'Facebook', name: chat.name, image: avatar, group,
    onChat: !group && (controller.canSendTo?.(accountId) ?? controller.canSend) ? () => requestAnimationFrame(() => input.current?.focus()) : undefined,
    onCall: !group && controller.call?.canCall(accountId) ? () => { void controller.call?.start(accountId, chat.threadId, 'voice'); } : undefined };
  const peers = new Map(controller.threads.filter(t => t.accountId === accountId && !t.group && t.id !== chat.threadId).map(t => [t.id, t]));
  const sendable = controller.canSendTo ? controller.canSendTo(accountId) : controller.canSend;
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [fileError, setFileError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const quote = useChatReply(chat.key, input, draft);
  const bytes = new TextEncoder().encode(quote.text).length;
  // A controller is rebuilt on every live update. Open only when the target changes.
  const openThread = useRef(controller.openThread);
  openThread.current = controller.openThread;
  useEffect(() => { void openThread.current(accountId, chat.threadId); }, [accountId, chat.threadId]);

  async function submit() {
    const text = quote.text;
    if (!draft.trim() || bytes > 10000 || !sendable || sending) return;
    setSending(true);
    try { if (await controller.send(accountId, chat.threadId, text)) { quote.cancel(); setDraft((current) => current === draft ? '' : current); } } finally { setSending(false); }
  }
  async function sendFiles(files: File[]) {
    if (!controller.sendFile || !sendable || sending) return;
    const { sendable: list, skipped } = planFiles(files);
    setFileError(''); setSending(true);
    const problems: string[] = [];
    try {
      for (const file of list) {
        try { await inspectFile(file); if (!(await controller.sendFile(accountId, chat.threadId, file))) problems.push(`Không gửi được ${file.name}.`); }
        catch (e) { problems.push(e instanceof Error ? e.message : `Không gửi được ${file.name}.`); }
      }
    } finally { setSending(false); }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const canAttach = !!controller.sendFile && sendable && !sending;
  const drop = useFileDrop((files) => void sendFiles(files), canAttach);
  const canCall = !!controller.call?.canCall(accountId);
  const fileInput = useRef<HTMLInputElement>(null);
  function insertText(text: string) {
    const el = input.current, start = el?.selectionStart ?? draft.length, end = el?.selectionEnd ?? draft.length;
    setDraft(draft.slice(0, start) + text + draft.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + text.length, start + text.length); });
  }

  return <section className="chat-dock-window" aria-label={`Chat với ${chat.name}`} onFocusCapture={() => markPopupSeen(chat.key)} {...drop.props}>
    {drop.over && <div className="chat-drop-overlay" aria-hidden="true"><span>Thả tệp để gửi</span><small>{FILE_TYPES_HINT} {FILE_DROP_HINT}</small></div>}
    <header className="chat-dock-window-header">
      <ProfileAvatar profile={profile} />
      <strong title={chat.name}><ChatName name={chat.name} scope={chatScope(backgroundId, chat.threadId)} /></strong>
      {canCall && <>
        <button type="button" aria-label="Gọi thoại" title="Gọi thoại" onClick={() => void controller.call?.start(accountId, chat.threadId, 'voice')}><Icon name="phone" size={16} /></button>
        <button type="button" aria-label="Gọi video" title="Gọi video" onClick={() => void controller.call?.start(accountId, chat.threadId, 'video')}><Icon name="camera" size={16} /></button>
      </>}
      <button type="button" aria-label="Thu nhỏ" title="Thu nhỏ" onClick={() => togglePopupChat(chat.key)}><Icon name="minus" size={16} /></button>
      <button type="button" aria-label="Đóng" title="Đóng" onClick={() => closePopupChat(chat.key)}><Icon name="close" size={16} /></button>
    </header>
    <ConversationChatArea backgroundId={backgroundId} backgroundThread={chat.threadId}
        reactionScope={accountId === 'personal' ? { channel: 'messenger', account: accountId, threadId: chat.threadId, group: false } : undefined}
      messages={messages}
      resetKey={chat.key}
      showSenderNames={thread?.group ?? (group || hasMultipleSenders(messages))}
      isMedia={(m) => !!m.image && !m.text.trim()}
      renderAvatar={m => {
        if (!group && !m.senderId) return <ProfileAvatar profile={profile} />;
        const peer = m.senderId && accountId === 'personal' ? peers.get(m.senderId) : undefined;
        return <ProfileAvatar profile={{ network: 'Facebook', memberOf: chat.name, name: peer?.name || m.sender, image: peer?.avatar,
          onChat: peer ? () => openPopupChat({ key: `messenger:${accountId}:${peer.id}`, channel: 'messenger', accountId, group: false, name: peer.name, avatar: peer.avatar, threadId: peer.id }) : undefined }} />;
      }}
      renderBody={(m) => <ChannelMessageBody message={m} />}
      canReply={!!sendable}
      onReply={quote.start}
        copyOf={messageCopy}
      typeLabel={(m) => m.kind === 'image' ? 'Ảnh' : m.kind === 'file' ? 'Tệp' : 'Tin nhắn văn bản'}
    />
    {fileError && <div className="chat-dock-window-error" role="alert">{fileError}</div>}
    <ConversationChatInput media={()=>messages.map(m=>m.image)} accountKey={backgroundId} threadKey={chat.threadId}
      draft={draft}
      onDraftChange={setDraft}
      onSubmit={() => void submit()}
      inputRef={input}
      inputId={`popup-input-${chat.key}`}
      hintId={`popup-hint-${chat.key}`}
      placeholder={sendable ? 'Nhập tin nhắn…' : 'Không thể gửi trong hội thoại này'}
      hint={bytes > 10000 ? 'Tin nhắn vượt giới hạn 10.000 byte.' : null}
      disabled={!sendable}
      canSend={sendable && !sending && !!draft.trim() && bytes <= 10000}
      sending={sending}
      overLimit={bytes > 10000}
      maxLength={10000}
      reply={quote.reply}
      onCancelReply={quote.cancel}
      onPasteFiles={canAttach ? (files) => void sendFiles(files) : undefined}
      toolbar={<ChatInputTools disabled={!sendable} attachDisabled={!canAttach} attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'} onInsert={insertText} onAttach={() => fileInput.current?.click()} />}
    />
    <input ref={fileInput} type="file" multiple accept={CHAT_ACCEPT} hidden aria-label="Chọn tệp để gửi" onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ''; if (picked.length) void sendFiles(picked); }} />
  </section>;
}
