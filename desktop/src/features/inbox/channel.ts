// Contract between the unified inbox and a non-Zalo channel (Messenger, Mail...). A channel implements one
// controller hook; the generic <ChannelInbox> renders the thread list and the chat from it, so a channel
// never touches the inbox layout. Provider secrets stay native (OS keychain); only these plain DTOs cross.
import type { ComponentType, ReactNode } from 'react';

export type ChannelId = 'messenger' | 'mail' | 'linkedin' | 'discord' | 'telegram';
export type ChannelAccount = {
  id: string;
  backgroundId?: string;
  name: string | null;
  avatar?: string;
  connected: boolean;
  /** Availability of this account's conversation list. */
  listState?: 'loading' | 'ready' | 'error';
  /** Unread count shown next to the account and summed into the channel total. */ unread?: number;
};
/** A server-like grouping of a channel's conversations (a Discord server). */
export type ChannelSpace = { id: string; accountId: string; name: string; icon?: string };
export type ChannelThread = {
  /** Portraits of some members of a group, when the service shows them; the list then draws a collage. */ avatars?: string[];
  /** Somebody tagged the user in this conversation and it is not read yet. */ mentioned?: boolean;
  /** Name of the space the conversation belongs to, for lists that mix spaces. */ spaceName?: string;
  /** Id of the ChannelSpace this conversation belongs to; such conversations only show once their space is picked. */ space?: string;
  /** Header the conversation is listed under inside its space, and its indent step. */ section?: string;
  depth?: number;
  /** A thread (sub-channel) listed under the channel `parentId`. */ thread?: boolean;
  parentId?: string;
  mail?: { subject: string; senders: string[] };
  localAccount?: string;
  facebookProfile?: string;
  id: string;
  group?: boolean;
  /** People in a group, when the provider shows the count. */ members?: number;
  accountId: string;
  name: string;
  avatar?: string;
  preview: string;
  /** ms since epoch */ timestamp: number;
  unread?: boolean;
  /** A conversation with someone the user never answered; listed under the "người lạ" tab. */ stranger?: boolean;
};
export type ChannelMessage = {
  /** The sender's own colour for the name (a role colour), when the service has one. */ senderColor?: string;
  /** A small label after the sender's name ("APP" for a bot). */ senderBadge?: string;
  sticker?: boolean;
  /** Handle of a message the service can answer natively (a real reply, not a quoted text); see ChannelController.send. */ replyToken?: string;
  /** Dung lượng từng tệp trong `files` (cùng thứ tự), khi dịch vụ cho biết. */ fileSizes?: string[];
  senderId?: string;
  id: string;
  sender: string;
  text: string;
  /** seconds or ms since epoch, as a string */ timestamp: string;
  self: boolean;
  reactionToken?: string;
  /** Set in the session once the service confirmed the message was unsent. */
  recalled?: boolean;
  reactionIcons?: string;
  delivery?: 'sending' | 'failed' | 'preview';
  kind?: 'file' | 'image';
  /** The sender's picture (a group chat: shown beside their messages). */ avatar?: string;
  /** People tagged in the text, spelled as in it; shown highlighted. */ mentions?: string[];
  /** The text carries light markdown (bold, italic, code, code blocks, headings, bullets, links) that the view renders. */ rich?: boolean;
  /** Reactions other people left on the message (shown, not clickable). */ reactions?: {
    emoji: string;
    count: number;
    /** A custom emoji that is a picture rather than a character. */ image?: string;
  }[];
  /** Names of attached files, shown as file chips. */ files?: string[];
  /** All photos when a message has several (the first is also `image`). */ images?: string[];
  /** The message this one answers; `targetId` is that message when it is among the loaded ones. */ reply?: {
    sender: string;
    text: string;
    targetId?: string;
  };
  /** Link previews: title, a short description and the address. */ embeds?: {
    author?: string;
    title: string;
    description: string;
    url: string;
    color?: string;
    fields?: { name: string; value: string }[];
  }[];
  /** Small inline photo as a data URL. */ image?: string;
  /** Raw email HTML; the view sanitizes it before rendering. */ html?: string;
  /** Mail only, from the mail server: sender/recipient addresses and attachment names (no bytes). */ mailInfo?: {
    from: string;
    to: string;
    attachments: { name: string; size: number }[];
  };
};

// Some providers omit the group flag. Keep author names when several people speak.
export function hasMultipleSenders(messages: ChannelMessage[]) {
  let first = '';
  for (const message of messages) {
    if (message.self || !message.sender) continue;
    if (first && first !== message.sender) return true;
    first = message.sender;
  }
  return false;
}

/** A message the service shows as pinned in a conversation. */
export type ChannelPin = {
  id: string;
  sender: string;
  text: string;
  mentions?: string[];
  avatar?: string | null;
  /** Photos of the pinned message, as small data URLs. */ images?: string[];
  /** ms since epoch */ createdTime: number;
};
/** The reactions the message menu offers. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '✅', '👀', '🔥'] as const;
export type ChannelController = {
  channel: ChannelId;
  label: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  error: string | null;
  accounts: ChannelAccount[];
  /** Servers listed under the accounts in the sidebar. */
  spaces?: ChannelSpace[];
  /** Threads of every account; the view filters by the selected account. */
  threads: ChannelThread[];
  /** Messages by `${accountId}:${threadId}`. */
  messages: Record<string, ChannelMessage[]>;
  loadingThread: string | null;
  /** True while a thread's messages are still being read; without it only `loadingThread` (one thread at a time) is known. */
  isLoadingThread?: (accountId: string, threadId: string) => boolean;
  /** False when the provider cannot send (read-only channel or expired reply window). */
  canSend: boolean;
  canSendThread?: (accountId: string, threadId: string) => boolean;
  composeHint?: string;
  /** Per-account override of `canSend`, for channels where some accounts are read-only and others are not. */
  canSendTo?: (accountId: string) => boolean;
  /** Recovery form for an account whose history is locked (e.g. E2EE PIN); null when the channel or account has none. */
  restoreForm?: (accountId: string) => ReactNode | null;
  /** Show the "Tin nhắn / Tin nhắn người lạ" tabs (the channel fills `stranger` on its threads). */
  strangerTab?: boolean;
  /** The message box offers formatting; `send` then also receives the sanitized HTML. */
  richText?: boolean;
  /** Voice/video call from the conversation header (only where the channel can call). */
  call?: {
    canCall: (accountId: string) => boolean;
    start: (accountId: string, threadId: string, kind: 'voice' | 'video') => Promise<boolean>;
  };
  /** The user looked at an account (or all accounts when null): its unread counter is cleared until something new arrives. */
  markSeen?: (accountId: string | null, threadId?: string) => void;
  refresh: () => Promise<void>;
  openThread: (accountId: string, threadId: string) => Promise<void>;
  send: (
    accountId: string,
    threadId: string,
    text: string,
    html?: string,
    typing?: boolean,
    replyTo?: string,
  ) => Promise<boolean>;
  /** Optional: who is writing right now, by `${accountId}:${threadId}`, as the service words it ("Jason đang nhập…"). */
  typing?: Record<string, string>;
  /** Optional: the member list the service shows for a conversation, by `${accountId}:${threadId}`, with the group each name sits under ("Trực tuyến"). */
  members?: Record<
    string,
    {
      name: string;
      group: string;
      color?: string;
      status?: string;
      badge?: string;
      note?: string;
      avatar?: string | null;
    }[]
  >;
  /** Optional: leave a reaction (one of QUICK_REACTIONS) on a message on the service itself. */
  react?: (accountId: string, threadId: string, messageId: string, emoji: string) => Promise<boolean>;
  /** Optional: how to save the file of a message (null when it has none or cannot be fetched); resolves with where it was saved. */
  fileDownload?: (accountId: string, threadId: string, message: ChannelMessage) => (() => Promise<string>) | null;
  /** Optional: change or remove one of the user's own messages on the service itself (only for channels that can). */
  editMessage?: (accountId: string, threadId: string, messageId: string, text: string) => Promise<boolean>;
  deleteMessage?: (accountId: string, threadId: string, messageId: string) => Promise<boolean>;
  /** Optional: unsend one of the user's own messages for everyone by driving the service's page; resolves with an error text, or null when done. */
  recall?: {
    canRecall: (accountId: string, threadId: string, message: ChannelMessage) => boolean;
    note: string;
    run: (accountId: string, threadId: string, message: ChannelMessage) => Promise<string | null>;
  };
  /** Optional: the messages pinned in a conversation, read from the service on request. */
  loadPins?: (accountId: string, threadId: string) => Promise<ChannelPin[]>;
  /** Optional: attach and send a file (the inbox validates type and size first). */
  sendFile?: (accountId: string, threadId: string, file: File) => Promise<boolean>;
  removeAccount: (accountId: string) => Promise<void>;
  /** Called by the inbox while this channel is on screen (true) and when it is left (false); use it to start/stop polling. Must be a stable function. */
  setActive?: (active: boolean) => void;
  /** Optional: keep refreshing while the channel is off screen (true while it has an account) so new messages still notify. Must be a stable function. */
  setBackground?: (background: boolean) => void;
  /** New-conversation form (new mail); when present the list header offers a compose button. */
  ComposeForm?: ComponentType<{
    accountId: string | null;
    onDone: () => void;
    onCancel: () => void;
    onAddAccount?: () => void;
  }>;
  /** Form shown in the "add account" dialog. Call onDone after the account was saved. */
  ConnectForm: ComponentType<{ onDone: () => void; onCancel: () => void }>;
};

export const messageKey = (accountId: string, threadId: string) => `${accountId}:${threadId}`;

/** Per-conversation choices the user made in the list menu (pin, mark unread, hide); keyed by `${accountId}|${threadId}`. */
export type ThreadPref = {
  pinned?: boolean;
  unread?: boolean;
  hiddenAt?: number;
  /** The user cleared the unread status at this time; it comes back with a newer message. */ readAt?: number;
};
export const threadPrefId = (thread: { accountId: string; localAccount?: string; id: string }) =>
  `${thread.localAccount ?? thread.accountId}|${thread.id}`;
/** A hidden conversation comes back once it has something newer than the moment it was hidden. */
export const isHiddenThread = (pref: ThreadPref | undefined, timestamp: number) =>
  !!pref?.hiddenAt && timestamp <= pref.hiddenAt;

/** Whether the list shows the unread status: marked unread by hand, or unread and not cleared since its latest message. */
export const isUnreadThread = (thread: ChannelThread, pref: ThreadPref | undefined) =>
  !!pref?.unread || (!!thread.unread && !(pref?.readAt && thread.timestamp <= pref.readAt));

/** List order: pinned first, then unread, then the newest message first. */
export function compareThreads(prefs: Record<string, ThreadPref> | undefined) {
  const rank = (thread: ChannelThread) => {
    const pref = prefs?.[threadPrefId(thread)];
    return (pref?.pinned ? 2 : 0) + (isUnreadThread(thread, pref) ? 1 : 0);
  };
  return (left: ChannelThread, right: ChannelThread) => rank(right) - rank(left) || right.timestamp - left.timestamp;
}
