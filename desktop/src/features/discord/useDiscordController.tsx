import { confirmDialog } from '@/shared/confirm';
import {
  acquireDiscordPolling,
  deleteDiscordMessage,
  editDiscordMessage,
  forgetDiscord,
  loadDiscordAccounts,
  loadDiscordPins,
  openDiscordConversation,
  reactDiscordMessage,
  refreshAllDiscord,
  sendDiscordFile,
  sendDiscordText,
  useDiscord,
} from '@/features/discord/Discord';
import { DiscordConnectForm } from '@/features/discord/DiscordConnectForm';
import {
  type DiscordMessage,
  type DiscordConversation,
  conversationPreview,
  conversationTitle,
  lastMessagePreview,
  messageFiles,
  messageImage,
  messageImages,
  messageKind,
  messageText,
  threadKey,
} from '@/features/discord/helpers.mjs';
import type { ChannelController, ChannelMessage, ChannelSpace, ChannelThread } from '@/features/inbox/channel';
import { useCallback, useEffect, useMemo } from 'react';

// Adapts the Discord store to the generic inbox contract. Only real capabilities are on: read and send plain text.
// No call, file, reaction or unread count: the personal web page gives no read state, so "unread" is only Lumina's own mark.
// Lumina choices (labels, pins, notes, wallpaper) are keyed by `discord:personal:<accountId>` + channel and never shared between accounts.
const localAccountKey = (accountId: string) => `discord:personal:${accountId}`;

const spaceOf = (accountId: string, guildId?: string) => (guildId ? `${accountId}:${guildId}` : '');

function guildFields(accountId: string, conversation: DiscordConversation) {
  if (conversation.kind !== 'guild') return {};
  return {
    space: spaceOf(accountId, conversation.guildId),
    ...(conversation.category && { section: conversation.category }),
    ...(conversation.depth ? { depth: conversation.depth } : {}),
    ...(conversation.thread && { thread: true }),
    ...(conversation.parentId && { parentId: conversation.parentId }),
    ...(conversation.guildName && { spaceName: conversation.guildName }),
    ...(conversation.unreadCount ? { mentioned: true } : {}),
  };
}

function discordAuthor(message: DiscordMessage) {
  return {
    sender: message.self ? 'Bạn' : message.fromName || 'Discord',
    ...(message.bot ? { senderBadge: 'APP' } : {}),
    ...(message.senderColor ? { senderColor: message.senderColor } : {}),
    ...(message.avatar ? { avatar: message.avatar } : {}),
  };
}

function discordMedia(message: DiscordMessage) {
  const kind = messageKind(message);
  const image = messageImage(message);
  const images = messageImages(message);
  const files = messageFiles(message);
  return {
    ...(kind ? { kind } : {}),
    ...(image ? { image } : {}),
    ...(images.length > 1 ? { images } : {}),
    ...(files.length ? { files } : {}),
  };
}

export function useDiscordController(): ChannelController {
  const { accounts, accountsLoaded, conversations, messages, typing, members, loadingKey, error } = useDiscord();
  useEffect(() => {
    void loadDiscordAccounts();
  }, []);
  const hasAccount = accounts.length > 0;
  useEffect(() => {
    if (hasAccount) return acquireDiscordPolling();
  }, [hasAccount]);

  const spaces = useMemo<ChannelSpace[]>(
    () =>
      accounts.flatMap((account) => {
        const seen = new Map<string, ChannelSpace>();
        for (const conversation of conversations[account.id] ?? []) {
          const id = spaceOf(account.id, conversation.guildId);
          if (conversation.kind === 'guild' && id && !seen.has(id))
            seen.set(id, {
              id,
              accountId: account.id,
              name: conversation.guildName || 'Máy chủ Discord',
              ...(conversation.guildIcon ? { icon: conversation.guildIcon } : {}),
            });
        }
        return [...seen.values()];
      }),
    [accounts, conversations],
  );

  const threads = useMemo<ChannelThread[]>(
    () =>
      accounts.flatMap((account) =>
        (conversations[account.id] ?? []).map((conversation) => ({
          id: conversation.id,
          accountId: account.id,
          localAccount: localAccountKey(account.id),
          group: conversation.kind !== 'dm',
          ...(conversation.members ? { members: conversation.members } : {}),
          ...guildFields(account.id, conversation),
          name: conversation.kind === 'guild' ? conversation.name : conversationTitle(conversation),
          preview:
            conversation.kind === 'guild'
              ? ''
              : lastMessagePreview(messages[threadKey(account.id, conversation.id)]) ||
                conversationPreview(conversation),
          timestamp: conversation.updatedTime,
          ...(conversation.unreadCount ? { unread: true } : {}),
          ...(conversation.avatar ? { avatar: conversation.avatar } : {}),
        })),
      ),
    [accounts, conversations, messages],
  );

  const mapped = useMemo(() => {
    const out: Record<string, ChannelMessage[]> = {};
    for (const [key, list] of Object.entries(messages)) {
      // The page shows only the start of the answered message: find it among the earlier ones by its sender and opening words.
      const squash = (text: string) =>
        text
          .replace(/[*`~#•]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      const targetOf = (position: number, reply: { sender: string; text: string }) => {
        const probe = squash(reply.text)
          .replace(/^@\S+( \S+)?\s/, '')
          .slice(0, 24);
        for (let index = position - 1; index >= 0; index--) {
          const earlier = list[index]!;
          const body = squash(earlier.text);
          if (
            (earlier.fromName === reply.sender || (earlier.self && !reply.sender)) &&
            probe.length >= 4 &&
            body.includes(probe)
          )
            return earlier.id;
        }
        return null;
      };
      out[key] = list.map((message, position) => {
        const targetId = message.reply ? targetOf(position, message.reply) : null;
        const mentions = message.mentions?.filter((entry) => message.text.includes(entry));
        return {
          id: message.id,
          senderId: message.fromId,
          text: messageText(message),
          timestamp: String(message.createdTime),
          self: message.self,
          rich: true,
          ...discordAuthor(message),
          ...(mentions?.length ? { mentions } : {}),
          ...(message.reactions?.length
            ? {
                reactions: message.reactions.map((reaction) => ({
                  emoji: reaction.emoji,
                  count: reaction.count,
                  ...(reaction.image ? { image: reaction.image } : {}),
                })),
              }
            : {}),
          ...discordMedia(message),
          ...(message.reply
            ? {
                reply: {
                  ...message.reply,
                  ...(targetId && { targetId }),
                },
              }
            : {}),
          ...(message.embeds?.length ? { embeds: message.embeds } : {}),
        };
      });
    }
    return out;
  }, [messages]);

  const refresh = useCallback(() => refreshAllDiscord({ manual: true }), []);
  const openThread = useCallback(
    (accountId: string, threadId: string) => openDiscordConversation(accountId, threadId),
    [],
  );
  const send = useCallback(
    (accountId: string, threadId: string, text: string) => sendDiscordText(accountId, threadId, text),
    [],
  );
  const sendFile = useCallback(
    (accountId: string, threadId: string, file: File) => sendDiscordFile(accountId, threadId, file),
    [],
  );
  const removeAccount = useCallback(async (accountId: string) => {
    if (
      !(await confirmDialog(
        'Đăng xuất tài khoản Discord cá nhân này khỏi Lumina? Hồ sơ Trình duyệt Lumina và phiên đăng nhập riêng của nó sẽ bị xóa; tài khoản Discord và tin nhắn gốc không bị ảnh hưởng.',
      ))
    )
      return;
    await forgetDiscord(accountId);
  }, []);

  return {
    channel: 'discord',
    label: 'Discord',
    status: (error && !accountsLoaded) || (error && !hasAccount) ? 'error' : hasAccount ? 'connected' : 'disconnected',
    error,
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      ...(account.avatar ? { avatar: account.avatar } : {}),
      connected: true,
    })),
    spaces,
    threads,
    messages: mapped,
    typing,
    members,
    loadingThread: loadingKey,
    canSend: hasAccount,
    refresh,
    openThread,
    send,
    sendFile,
    loadPins: loadDiscordPins,
    react: reactDiscordMessage,
    editMessage: editDiscordMessage,
    deleteMessage: deleteDiscordMessage,
    removeAccount,
    ConnectForm: DiscordConnectForm,
  };
}
