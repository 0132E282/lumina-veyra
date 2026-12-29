import { useFileSendStatus } from '@/features/inbox/FileSendStatus';
import { usePopupAgentFocus } from '@/features/inbox/usePopupAgentFocus';
import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { makeVeyraThreadContext } from '@/features/agent/thread-context';
import { Icon } from '@/components/Icon';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { ChannelMessageBody } from '@/features/inbox/ChannelMessageBody';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { ChatName, chatScope } from '@/features/inbox/ChatOrganizer';
import { ChannelBadge, channelName } from '@/features/inbox/channel-logo';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { chatEmptyState } from '@/features/inbox/chat-empty-state';
import { ConversationEmpty } from '@/features/inbox/ConversationEmpty';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { hasMultipleSenders, messageKey, type ChannelController, type ChannelThread } from '@/features/inbox/channel';
import {
  CHAT_ACCEPT,
  FILE_DROP_HINT,
  FILE_TYPES_HINT,
  inspectFile,
  planFiles,
  skippedNote,
} from '@/features/inbox/chat-file';
import { messageCopy } from '@/features/inbox/clipboard';
import { dock } from '@/features/inbox/dock-style';
import { useDraggableWindow } from '@/features/inbox/useDraggableWindow';
import {
  closePopupChat,
  markPopupSeen,
  openPopupChat,
  togglePopupChat,
  type PopupChat,
} from '@/features/inbox/popup-chats';
import { useChatReply } from '@/features/inbox/useChatReply';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import { useMessengerController } from '@/features/messenger/useMessengerController';
import { useEffect, useMemo, useRef, useState } from 'react';

const NO_MESSAGES: never[] = [];

// Mini chat windows and bubbles of the non-Zalo channels. Only mounted while one of them is open, so the channel is
// not polled for nothing.
export function ChannelPopupHost({ chats }: { chats: PopupChat[] }) {
  const controller = useMessengerController();
  const expanded = chats.filter((chat) => !chat.minimized);
  const minimized = chats.filter((chat) => chat.minimized);
  // Keyed by account and thread: the same thread id can exist under several accounts.
  const threadsByKey = useMemo(
    () => new Map(controller.threads.map((thread) => [messageKey(thread.accountId, thread.id), thread])),
    [controller.threads],
  );
  return (
    <>
      <div className={dock.windows}>
        {expanded.map((chat) => (
          <ChannelPopupWindow
            key={chat.key}
            chat={chat}
            controller={controller}
            thread={threadsByKey.get(messageKey(chat.accountId ?? '', chat.threadId))}
          />
        ))}
      </div>
      {minimized.length > 0 && (
        <div className={dock.bubbles}>
          {minimized.map((chat) => {
            const thread = threadsByKey.get(messageKey(chat.accountId ?? '', chat.threadId));
            return (
              <div className={dock.bubble} key={chat.key}>
                <button
                  type="button"
                  className={`${dock.bubbleOpen} ${thread?.unread ? dock.bubbleRing : ''}`}
                  title={`${channelName(chat.channel)} · ${chat.name}`}
                  aria-label={`Mở chat ${channelName(chat.channel)} với ${chat.name}${thread?.unread ? ', có tin chưa đọc' : ''}`}
                  onClick={() => togglePopupChat(chat.key)}
                >
                  <ConversationAvatar name={chat.name} image={thread?.avatar ?? chat.avatar} />
                  <ChannelBadge channel={chat.channel} className="-right-0.5 -bottom-0.5" />
                  {thread?.unread && <span className={dock.badge}>•</span>}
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
          })}
        </div>
      )}
    </>
  );
}

function ChannelPopupWindow({
  chat,
  controller,
  thread,
}: {
  chat: PopupChat;
  controller: ChannelController;
  thread: ChannelThread | undefined;
}) {
  const accountId = chat.accountId ?? '';
  const backgroundId = isPersonalAccountId(accountId)
    ? controller.accounts.find((account) => account.id === accountId)?.backgroundId
    : 'messenger:' + accountId;
  const avatar = thread?.avatar ?? chat.avatar;
  const messages = controller.messages[messageKey(accountId, chat.threadId)] ?? NO_MESSAGES;
  const loading = controller.isLoadingThread
    ? controller.isLoadingThread(accountId, chat.threadId)
    : controller.loadingThread === messageKey(accountId, chat.threadId);
  const group =
    thread?.group ??
    (chat.group || messages.some((message) => !!message.senderId && message.senderId !== chat.threadId));
  function focusComposer() {
    requestAnimationFrame(() => input.current?.focus());
  }
  function startCall(kind: 'voice' | 'video') {
    void controller.call?.start(accountId, chat.threadId, kind);
  }
  const profile: Profile = {
    network: 'Facebook',
    name: chat.name,
    image: avatar,
    group,
    onChat: !group && (controller.canSendTo?.(accountId) ?? controller.canSend) ? focusComposer : undefined,
    onCall: !group && controller.call?.canCall(accountId) ? () => startCall('voice') : undefined,
  };
  const peers = useMemo(
    () =>
      new Map(
        controller.threads
          .filter((thread) => thread.accountId === accountId && !thread.group && thread.id !== chat.threadId)
          .map((thread) => [thread.id, thread]),
      ),
    [controller.threads, accountId, chat.threadId],
  );
  const sendable = controller.canSendTo ? controller.canSendTo(accountId) : controller.canSend;
  const [draft, setDraft] = useState('');
  const move = useDraggableWindow(chat.key);
  const aiFocus = usePopupAgentFocus(move.windowProps.ref);
  useThreadAgentContext({
    channel: controller.channel,
    accountId,
    threadId: chat.threadId,
    name: chat.name,
    messages,
    popup: true,
    disabled: !aiFocus.active,
    onUseReply: (text) => setDraft((previous) => (previous ? `${previous}\n${text}` : text)),
  });
  const [sending, setSending] = useState(false);
  const [fileError, setFileError] = useState('');
  const fileStatus = useFileSendStatus();
  const input = useRef<HTMLTextAreaElement>(null);
  const quote = useChatReply(chat.key, input, draft);
  const bytes = new TextEncoder().encode(quote.text).length;
  // A controller is rebuilt on every live update. Open only when the target changes.
  const openThread = useRef(controller.openThread);
  openThread.current = controller.openThread;
  useEffect(() => {
    void openThread.current(accountId, chat.threadId);
  }, [accountId, chat.threadId]);

  async function submit() {
    const replyTo = quote.reply ? messages.find((message) => message.id === quote.reply!.id)?.replyToken : undefined;
    const text = replyTo ? draft : quote.text;
    if (!draft.trim() || bytes > 10000 || !sendable || sending) return;
    setSending(true);
    try {
      if (await controller.send(accountId, chat.threadId, text, undefined, undefined, replyTo)) {
        quote.cancel();
        setDraft((current) => (current === draft ? '' : current));
      }
    } finally {
      setSending(false);
    }
  }
  async function sendFiles(files: File[]) {
    if (!controller.sendFile || !sendable || sending) return;
    const { sendable: list, skipped } = planFiles(files);
    setFileError('');
    setSending(true);
    const problems: string[] = [];
    try {
      for (const file of list) {
        let finish: ((ok: boolean) => void) | undefined;
        try {
          await inspectFile(file);
          finish = fileStatus.track(accountId + ':' + chat.threadId, file);
          const ok = await controller.sendFile(accountId, chat.threadId, file);
          finish(ok);
          if (!ok) problems.push(`Không gửi được ${file.name}.`);
        } catch (error) {
          finish?.(false);
          problems.push(error instanceof Error ? error.message : `Không gửi được ${file.name}.`);
        }
      }
    } finally {
      setSending(false);
    }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const canAttach = !!controller.sendFile && sendable && !sending;
  const drop = useFileDrop((files) => void sendFiles(files), canAttach);
  const canCall = !!controller.call?.canCall(accountId);
  const fileInput = useRef<HTMLInputElement>(null);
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
          <ChatName name={chat.name} scope={chatScope(backgroundId, chat.threadId)} />
        </strong>
        {canCall && (
          <>
            <button type="button" aria-label="Gọi thoại" title="Gọi thoại" onClick={() => startCall('voice')}>
              <Icon name="phone" size={16} />
            </button>
            <button type="button" aria-label="Gọi video" title="Gọi video" onClick={() => startCall('video')}>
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
      <ConversationChatArea
        tail={fileStatus.view(accountId + ':' + chat.threadId)}
        backgroundId={backgroundId}
        backgroundThread={chat.threadId}
        reactionScope={
          isPersonalAccountId(accountId)
            ? { channel: 'messenger', account: accountId, threadId: chat.threadId, group: false }
            : undefined
        }
        messages={messages}
        empty={
          chatEmptyState(messages.length, loading) === 'messages' ? undefined : (
            <ConversationEmpty
              title={loading ? 'Đang tải tin nhắn…' : 'Chưa có tin nhắn trong hội thoại này'}
              action={loading ? undefined : controller.restoreForm?.(accountId)}
            />
          )
        }
        resetKey={chat.key}
        showSenderNames={thread?.group ?? (group || hasMultipleSenders(messages))}
        isMedia={(message) => !!message.image && !message.text.trim()}
        renderAvatar={(message) => {
          if (!group && !message.senderId) return <ProfileAvatar profile={profile} />;
          const peer = message.senderId && isPersonalAccountId(accountId) ? peers.get(message.senderId) : undefined;
          return (
            <ProfileAvatar
              profile={{
                network: 'Facebook',
                memberOf: chat.name,
                name: peer?.name || message.sender,
                image: peer?.avatar,
                onChat: peer
                  ? () =>
                      openPopupChat({
                        key: `messenger:${accountId}:${peer.id}`,
                        channel: 'messenger',
                        accountId,
                        group: false,
                        name: peer.name,
                        avatar: peer.avatar,
                        threadId: peer.id,
                      })
                  : undefined,
              }}
            />
          );
        }}
        renderBody={(message) => {
          const download = controller.fileDownload?.(accountId, chat.threadId, message);
          return (
            <ChannelMessageBody
              message={message}
              brightText={controller.channel === 'discord'}
              textFileCards
              onDownloadFile={
                download
                  ? async () => {
                      const path = await download();
                      showChatNotice(`Đã tải về: ${path}`);
                    }
                  : undefined
              }
            />
          );
        }}
        canReply={!!sendable}
        onReply={quote.start}
        copyOf={messageCopy}
        typeLabel={(message) =>
          message.kind === 'image' ? 'Ảnh' : message.kind === 'file' ? 'Tệp' : 'Tin nhắn văn bản'
        }
      />
      {fileError && (
        <div className={dock.error} role="alert">
          {fileError}
        </div>
      )}
      <ConversationChatInput
        aiContext={makeVeyraThreadContext({
          channel: controller.channel,
          accountId,
          threadId: chat.threadId,
          name: chat.name,
          messages,
        })}
        media={() => messages.map((message) => message.image)}
        accountKey={backgroundId}
        threadKey={chat.threadId}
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
        toolbar={
          <ChatInputTools
            disabled={!sendable}
            attachDisabled={!canAttach}
            attachTitle={controller.sendFile ? 'Gửi tệp' : 'Kênh này chưa hỗ trợ gửi tệp'}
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
