import { useFileSendStatus } from '@/features/inbox/FileSendStatus';
import { scopedZaloAttachment } from '@/features/inbox/zalo-attachment-scope';
import { usePopupAgentFocus } from '@/features/inbox/usePopupAgentFocus';
import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { makeVeyraThreadContext } from '@/features/agent/thread-context';
import { Icon } from '@/components/Icon';
import { ChannelBadge, channelName } from '@/features/inbox/channel-logo';
import { ChannelPopupHost } from '@/features/inbox/ChannelPopups';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { ChatName, chatScope } from '@/features/inbox/ChatOrganizer';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { ZaloMessageBody } from '@/features/inbox/ZaloMessageBody';
import { isCaptionedImage } from '@/features/inbox/zalo-caption';
import {
  batchPhotos,
  CHAT_ACCEPT,
  FILE_DROP_HINT,
  FILE_TYPES_HINT,
  inspectFile,
  planFiles,
  skippedNote,
} from '@/features/inbox/chat-file';
import { toMs } from '@/features/inbox/chat-time';
import { messageCopy } from '@/features/inbox/clipboard';
import { dock } from '@/features/inbox/dock-style';
import { useDraggableWindow } from '@/features/inbox/useDraggableWindow';
import {
  closePopupChat,
  markPopupSeen,
  openPopupChat,
  togglePopupChat,
  usePopupChats,
  type PopupChat,
} from '@/features/inbox/popup-chats';
import { useChatReply } from '@/features/inbox/useChatReply';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { openZaloForCall } from '@/features/inbox/zalo-call';
import {
  downloadZaloAttachment,
  loadZaloText,
  loadZaloVideo,
  sendZaloFile,
  zaloStickers,
  sendZaloText,
  useZaloThread,
  verifyDirect,
} from '@/features/zalo/Zalo';
import { useRef, useState } from 'react';

// Mini chat windows (expanded) and avatar bubbles (minimised), stacked at the bottom right of every screen.
export function ChatDock() {
  const chats = usePopupChats();
  if (!chats.length) return null;
  const zalo = chats.filter((chat) => chat.channel === 'zalo');
  const others = chats.filter((chat) => chat.channel !== 'zalo');
  const expanded = zalo.filter((chat) => !chat.minimized);
  const minimized = zalo.filter((chat) => chat.minimized);
  return (
    <div className={dock.root} aria-label="Cửa sổ chat nhỏ">
      <div className={dock.windows}>
        {expanded.map((chat) => (
          <PopupChatWindow key={chat.key} chat={chat} />
        ))}
      </div>
      {minimized.length > 0 && (
        <div className={dock.bubbles}>
          {minimized.map((chat) => (
            <PopupChatBubble key={chat.key} chat={chat} />
          ))}
        </div>
      )}
      {others.length > 0 && <ChannelPopupHost chats={others} />}
    </div>
  );
}

function PopupChatBubble({ chat }: { chat: PopupChat }) {
  const { messages } = useZaloThread(chat);
  const unread = messages.filter((message) => !message.self && toMs(message.timestamp) > chat.seenAt).length;
  return (
    <div className={dock.bubble}>
      <button
        type="button"
        className={`${dock.bubbleOpen} ${unread > 0 ? dock.bubbleRing : ''}`}
        title={`${channelName(chat.channel)} · ${chat.name}`}
        aria-label={`Mở chat ${channelName(chat.channel)} với ${chat.name}${unread ? `, ${unread} tin chưa đọc` : ''}`}
        onClick={() => togglePopupChat(chat.key)}
      >
        <ConversationAvatar name={chat.name} image={chat.avatar} />
        <ChannelBadge channel={chat.channel} className="-right-0.5 -bottom-0.5" />
        {unread > 0 && <span className={dock.badge}>{unread > 9 ? '9+' : unread}</span>}
      </button>
      <button
        type="button"
        className={dock.bubbleClose}
        aria-label={`Đóng chat với ${chat.name}`}
        onClick={() => closePopupChat(chat.key)}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

function PopupChatWindow({ chat }: { chat: PopupChat }) {
  const {
    messages,
    attachments,
    connected: online,
    sending,
    error,
    selectedAccount,
    threadProfiles,
    verifiedDirect,
  } = useZaloThread(chat);
  const ownerId = chat.accountId;
  const backgroundId = ownerId ? 'zalo:' + ownerId : undefined;
  const connected =
    online && !!ownerId && ownerId === selectedAccount && (chat.group || verifiedDirect.includes(chat.threadId));
  const groupLocked = !!chat.group && !!threadProfiles[`group:${chat.threadId}`]?.sendRestricted;
  const canCompose = connected && !groupLocked;
  const profile: Profile = {
    network: 'Zalo',
    name: chat.name,
    image: chat.avatar,
    group: chat.group,
    onChat: !chat.group && connected ? () => requestAnimationFrame(() => input.current?.focus()) : undefined,
    onCall: !chat.group
      ? () => {
          void openZaloForCall(chat.name).then(setCallNote);
        }
      : undefined,
  };
  const [draft, setDraft] = useState('');
  const move = useDraggableWindow(chat.key);
  const aiFocus = usePopupAgentFocus(move.windowProps.ref);
  useThreadAgentContext({
    channel: 'zalo',
    accountId: ownerId === selectedAccount ? ownerId : undefined,
    threadId: (chat.group ? 'group:' : 'user:') + chat.threadId,
    name: chat.name,
    messages,
    popup: true,
    disabled: !aiFocus.active,
    onUseReply: (text) => setDraft((previous) => (previous ? `${previous}\n${text}` : text)),
  });
  const input = useRef<HTMLTextAreaElement>(null);
  const quote = useChatReply(chat.key, input, draft);
  const bytes = new TextEncoder().encode(quote.text).length;
  const attachmentFor = (id: string) =>
    scopedZaloAttachment(
      attachments,
      ownerId,
      selectedAccount,
      `${chat.group ? 'group' : 'user'}:${chat.threadId}:${id}`,
    );
  const [fileError, setFileError] = useState('');
  const fileStatus = useFileSendStatus();
  const [callNote, setCallNote] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  async function sendFiles(files: File[]) {
    if (!canCompose || sending) return;
    setFileError('');
    const { sendable, skipped } = planFiles(files);
    const problems: string[] = [];
    for (const [file, ...more] of batchPhotos(sendable)) {
      let finish: ((ok: boolean) => void)[] = [];
      try {
        const { width, height } = await inspectFile(file);
        const extra = await Promise.all(more.map(async (item) => ({ file: item, ...(await inspectFile(item)) })));
        finish = [file, ...more].map((item) => fileStatus.track(chat.threadId, item));
        const ok = await sendZaloFile(chat, file, width, height, ownerId, extra);
        finish.forEach((done) => done(ok));
        if (!ok) problems.push('Không thể xác nhận gửi.');
      } catch (error) {
        finish.forEach((done) => done(false));
        problems.push(error instanceof Error ? error.message : 'Không đọc được tệp.');
      }
    }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const drop = useFileDrop((files) => void sendFiles(files), canCompose && !sending);
  function insertText(text: string) {
    const el = input.current,
      start = el?.selectionStart ?? draft.length,
      end = el?.selectionEnd ?? draft.length;
    setDraft(draft.slice(0, start) + text + draft.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  async function submit() {
    const text = quote.text;
    if (!draft.trim() || bytes > 10000 || !canCompose || sending) return;
    if (await sendZaloText(chat, text, quote.reply?.nativeId, quote.nativeQuote, false, ownerId)) {
      quote.cancel();
      setDraft((current) => (current === draft ? '' : current));
    }
  }
  return (
    <section
      className={dock.window}
      {...move.windowProps}
      aria-label={`${channelName(chat.channel)} · ${chat.name}`}
      onFocusCapture={() => {
        aiFocus.activate();
        markPopupSeen(chat.key);
      }}
      {...drop.props}
    >
      {drop.over && (
        <div className={dock.dropOverlay} aria-hidden="true">
          <span className={dock.dropTitle}>Thả tệp để gửi</span>
          <small className={dock.dropHint}>
            {FILE_TYPES_HINT} {FILE_DROP_HINT}
          </small>
        </div>
      )}
      <header className={dock.header} {...move.headerProps}>
        <span className="relative flex flex-none" title={channelName(chat.channel)}>
          <ProfileAvatar profile={profile} />
          <ChannelBadge channel={chat.channel} className="right-0.5 -bottom-1" />
        </span>
        <strong className={dock.title} title={chat.name}>
          <ChatName
            name={chat.name}
            scope={chatScope(backgroundId, (chat.group ? 'group:' : 'user:') + chat.threadId)}
          />
        </strong>
        {!chat.group && (
          <>
            <button
              type="button"
              className={dock.call}
              aria-label="Gọi thoại"
              title="Gọi thoại (mở ứng dụng Zalo)"
              onClick={() => void openZaloForCall(chat.name).then(setCallNote)}
            >
              <Icon name="phone" size={16} />
            </button>
            <button
              type="button"
              className={dock.call}
              aria-label="Gọi video"
              title="Gọi video (mở ứng dụng Zalo)"
              onClick={() => void openZaloForCall(chat.name).then(setCallNote)}
            >
              <Icon name="camera" size={16} />
            </button>
          </>
        )}
        <button type="button" aria-label="Thu nhỏ" title="Thu nhỏ" onClick={() => togglePopupChat(chat.key)}>
          <Icon name="minus" size={16} />
        </button>
        <button type="button" aria-label="Đóng" title="Đóng" onClick={() => closePopupChat(chat.key)}>
          <Icon name="close" size={16} />
        </button>
      </header>
      {callNote && (
        <div className={dock.note} role="status">
          {callNote}{' '}
          <button type="button" className={dock.noteButton} onClick={() => setCallNote('')}>
            Đóng
          </button>
        </div>
      )}
      <ConversationChatArea
        tail={fileStatus.view(chat.threadId)}
        backgroundId={backgroundId}
        backgroundThread={(chat.group ? 'group:' : 'user:') + chat.threadId}
        reactionScope={
          connected && selectedAccount
            ? { channel: 'zalo', account: selectedAccount, threadId: chat.threadId, group: chat.group }
            : undefined
        }
        messages={messages}
        resetKey={chat.key}
        showSenderNames={chat.group}
        renderAvatar={(message) => {
          if (!chat.group) return <ProfileAvatar profile={profile} />;
          const id = message.senderId;
          const peer = id ? threadProfiles['user:' + id] : undefined;
          const name = peer?.name || message.sender || 'Thành viên';
          return (
            <ProfileAvatar
              profile={{
                network: 'Zalo',
                name,
                image: peer?.image,
                memberOf: chat.name,
                onCall: id
                  ? () => {
                      void openZaloForCall(name).then(setCallNote);
                    }
                  : undefined,
                onChat:
                  connected && selectedAccount && id && /^[1-9]\d{0,127}$/.test(id) && id !== selectedAccount
                    ? () => {
                        void verifyDirect(id);
                        openPopupChat({
                          key: `zalo:${selectedAccount}:user:${id}`,
                          channel: 'zalo',
                          accountId: selectedAccount,
                          name,
                          avatar: peer?.image,
                          threadId: id,
                          group: false,
                        });
                      }
                    : undefined,
              }}
            />
          );
        }}
        isMedia={(message) => attachmentFor(message.id)?.kind === 'image' && !!attachmentFor(message.id)?.preview}
        isCaptioned={(message) => isCaptionedImage(message.text, attachmentFor(message.id))}
        renderBody={(message) => (
          <ZaloMessageBody
            account={ownerId}
            profiles={
              ownerId === selectedAccount
                ? new Map([
                    ...messages.flatMap((item) => {
                      if (!item.senderId || item.self) return [];
                      const person = threadProfiles['user:' + item.senderId];
                      return [
                        [
                          item.senderId,
                          {
                            network: 'Zalo' as const,
                            name: person?.name || item.sender || 'Thành viên',
                            image: person?.image,
                          },
                        ] as const,
                      ];
                    }),
                    ...messages.flatMap((item) =>
                      (item.mentions ?? []).flatMap((mention) => {
                        const person = threadProfiles['user:' + mention.uid];
                        return person?.name
                          ? [
                              [
                                mention.uid,
                                { network: 'Zalo' as const, name: person.name, image: person.image },
                              ] as const,
                            ]
                          : [];
                      }),
                    ),
                  ])
                : undefined
            }
            message={message}
            attachment={attachmentFor(message.id)}
            onDownload={() => downloadZaloAttachment(chat, message.id, ownerId)}
            onLoadText={
              ownerId && ownerId === selectedAccount && connected
                ? () => loadZaloText(chat, message.id, ownerId)
                : undefined
            }
            onTextDownload={
              ownerId && ownerId === selectedAccount && connected
                ? () => downloadZaloAttachment(chat, message.id, ownerId)
                : undefined
            }
            onLoadVideo={() => loadZaloVideo(chat, message.id, ownerId)}
          />
        )}
        downloadOf={(message) => {
          const file = attachmentFor(message.id);
          if (file?.kind === 'file' && /\.txt$/i.test(file.filename))
            return file.available && ownerId && ownerId === selectedAccount && connected
              ? () => downloadZaloAttachment(chat, message.id, ownerId)
              : null;
          return file?.available ? () => downloadZaloAttachment(chat, message.id, ownerId) : null;
        }}
        canReply={connected}
        onReply={(message) => quote.start(message, attachmentFor(message.id))}
        copyOf={(message) => messageCopy(message, attachmentFor(message.id))}
        typeLabel={(message) =>
          message.kind === 'image' ? 'Ảnh' : message.kind === 'file' ? 'Tệp' : 'Tin nhắn văn bản'
        }
      />
      {fileError && (
        <div className={dock.error} role="alert">
          {fileError}
        </div>
      )}
      {error && connected && (
        <div className={dock.error} role="alert">
          {error}
        </div>
      )}
      <ConversationChatInput
        aiContext={makeVeyraThreadContext({
          channel: 'zalo',
          accountId: ownerId === selectedAccount ? ownerId : undefined,
          threadId: (chat.group ? 'group:' : 'user:') + chat.threadId,
          name: chat.name,
          messages,
        })}
        media={() => messages.map((message) => attachmentFor(message.id)?.preview)}
        stickers={connected ? zaloStickers(chat, ownerId) : undefined}
        accountKey={backgroundId}
        threadKey={(chat.group ? 'group:' : 'user:') + chat.threadId}
        draft={draft}
        onDraftChange={setDraft}
        onSubmit={() => void submit()}
        inputRef={input}
        inputId={`popup-input-${chat.key}`}
        hintId={`popup-hint-${chat.key}`}
        placeholder={
          groupLocked
            ? 'Chỉ quản trị viên được nhắn trong nhóm này'
            : connected
              ? 'Nhập tin nhắn…'
              : 'Kết nối lại để gửi tin nhắn'
        }
        hint={bytes > 10000 ? 'Tin nhắn vượt giới hạn 10.000 byte.' : null}
        disabled={!canCompose}
        canSend={canCompose && !sending && !!draft.trim() && bytes <= 10000}
        sending={sending}
        overLimit={bytes > 10000}
        maxLength={10000}
        reply={quote.reply}
        onCancelReply={quote.cancel}
        onPasteFiles={canCompose && !sending ? (files) => void sendFiles(files) : undefined}
        toolbar={
          <ChatInputTools
            disabled={!canCompose}
            attachDisabled={!canCompose || sending}
            onInsert={insertText}
            onAttach={() => fileInput.current?.click()}
          />
        }
      />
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
    </section>
  );
}
