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
import { CHAT_ACCEPT, FILE_DROP_HINT, FILE_TYPES_HINT, sendChatFileBatches } from '@/features/inbox/chat-file';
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
  popupLayouts,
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
  const {
    zalo: { expanded, minimized },
    messenger,
  } = popupLayouts(chats);
  const hasMessenger = messenger.expanded.length + messenger.minimized.length > 0;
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
      {hasMessenger && <ChannelPopupHost layout={messenger} />}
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

function zaloAccountScope(ownerId?: string) {
  return ownerId ? 'zalo:' + ownerId : null;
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
  const threadKey = (chat.group ? 'group:' : 'user:') + chat.threadId;
  const ownerId = chat.accountId;
  const backgroundId = zaloAccountScope(ownerId);
  const connected =
    online && !!ownerId && ownerId === selectedAccount && (chat.group || verifiedDirect.includes(chat.threadId));
  const groupLocked = !!chat.group && !!threadProfiles[`group:${chat.threadId}`]?.sendRestricted;
  const canCompose = connected && !groupLocked;
  const profile: Profile = {
    network: 'Zalo',
    id: chat.threadId,
    name: chat.name,
    image: chat.avatar,
    group: chat.group,
    ...(!chat.group && connected && { onChat: () => requestAnimationFrame(() => input.current?.focus()) }),
    ...(!chat.group && {
      onCall: () => {
        void openZaloForCall(chat.name).then(setCallNote);
      },
    }),
  };
  const [draft, setDraft] = useState('');
  const move = useDraggableWindow(chat.key);
  const aiFocus = usePopupAgentFocus(move.windowProps.ref);
  useThreadAgentContext({
    channel: 'zalo',
    ...(ownerId === selectedAccount && { accountId: ownerId }),
    threadId: threadKey,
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
    scopedZaloAttachment(attachments, ownerId, selectedAccount, `${threadKey}:${id}`);
  const [fileError, setFileError] = useState('');
  const fileStatus = useFileSendStatus();
  const [callNote, setCallNote] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  async function sendFiles(files: File[]) {
    if (!canCompose || sending) return;
    setFileError('');
    const note = await sendChatFileBatches(files, {
      track: (file) => fileStatus.track(chat.threadId, file),
      send: ({ file, width, height }, more) => sendZaloFile(chat, file, width, height, ownerId, more),
      unconfirmed: 'Không thể xác nhận gửi.',
      unreadable: 'Không đọc được tệp.',
    });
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
  function renderWindowHeader() {
    return (
      <header className={dock.header} {...move.headerProps}>
        <span className="relative flex flex-none" title={channelName(chat.channel)}>
          <ProfileAvatar {...(profile && { profile: profile })} />
          <ChannelBadge channel={chat.channel} className="right-0.5 -bottom-1" />
        </span>
        <strong className={dock.title} title={chat.name}>
          <ChatName name={chat.name} scope={chatScope(backgroundId, threadKey)} />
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
    );
  }
  function renderMessageHistory() {
    return (
      <ConversationChatArea
        tail={fileStatus.view(chat.threadId)}
        {...(backgroundId && { backgroundId: backgroundId })}
        backgroundThread={threadKey}
        {...(connected &&
          selectedAccount && {
            reactionScope: { channel: 'zalo', account: selectedAccount, threadId: chat.threadId, group: chat.group },
          })}
        messages={messages}
        resetKey={chat.key}
        showSenderNames={chat.group}
        renderAvatar={(message) => {
          if (!chat.group) return <ProfileAvatar {...(profile && { profile: profile })} />;
          const id = message.senderId;
          const peer = id ? threadProfiles['user:' + id] : null;
          const name = peer?.name || message.sender || 'Thành viên';
          return (
            <ProfileAvatar
              profile={{
                network: 'Zalo',
                ...(id && { id }),
                name,
                image: peer?.image,
                memberOf: chat.name,
                ...(id && {
                  onCall: () => {
                    void openZaloForCall(name).then(setCallNote);
                  },
                }),
                ...(connected &&
                  selectedAccount &&
                  id &&
                  /^[1-9]\d{0,127}$/.test(id) &&
                  id !== selectedAccount && {
                    onChat: () => {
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
                    },
                  }),
              }}
            />
          );
        }}
        isMedia={(message) => attachmentFor(message.id)?.kind === 'image' && !!attachmentFor(message.id)?.preview}
        isCaptioned={(message) => isCaptionedImage(message.text, attachmentFor(message.id))}
        renderBody={(message) => (
          <ZaloMessageBody
            account={ownerId}
            {...(ownerId === selectedAccount && {
              profiles: new Map([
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
                      ? [[mention.uid, { network: 'Zalo' as const, name: person.name, image: person.image }] as const]
                      : [];
                  }),
                ),
              ]),
            })}
            message={message}
            attachment={attachmentFor(message.id)}
            onDownload={() => downloadZaloAttachment(chat, message.id, ownerId)}
            {...(ownerId &&
              ownerId === selectedAccount &&
              connected && { onLoadText: () => loadZaloText(chat, message.id, ownerId) })}
            {...(ownerId &&
              ownerId === selectedAccount &&
              connected && { onTextDownload: () => downloadZaloAttachment(chat, message.id, ownerId) })}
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
    );
  }
  function renderComposer() {
    return (
      <ConversationChatInput
        aiContext={makeVeyraThreadContext({
          channel: 'zalo',
          ...(ownerId === selectedAccount && { accountId: ownerId }),
          threadId: threadKey,
          name: chat.name,
          messages,
        })}
        media={() =>
          messages.map((message) => attachmentFor(message.id)?.preview).filter((url): url is string => !!url)
        }
        {...(connected && { stickers: zaloStickers(chat, ownerId) })}
        {...(backgroundId && { accountKey: backgroundId })}
        threadKey={threadKey}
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
        {...(canCompose && !sending && { onPasteFiles: (files) => void sendFiles(files) })}
        toolbar={
          <ChatInputTools
            disabled={!canCompose}
            attachDisabled={!canCompose || sending}
            onInsert={insertText}
            onAttach={() => fileInput.current?.click()}
          />
        }
      />
    );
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
      {renderWindowHeader()}
      {callNote && (
        <div className={dock.note} role="status">
          {callNote}{' '}
          <button type="button" className={dock.noteButton} onClick={() => setCallNote('')}>
            Đóng
          </button>
        </div>
      )}
      {renderMessageHistory()}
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
      {renderComposer()}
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
