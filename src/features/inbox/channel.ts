// Contract between the unified inbox and a non-Zalo channel (Messenger, Mail...). A channel implements one
// controller hook; the generic <ChannelInbox> renders the thread list and the chat from it, so a channel
// never touches the inbox layout. Provider secrets stay native (OS keychain); only these plain DTOs cross.
import type { ComponentType } from 'react';

export type ChannelId = 'messenger' | 'mail' | 'linkedin';
export type ChannelAccount = { id: string; backgroundId?: string; name: string | null; avatar?: string; connected: boolean; /** Unread count shown next to the account and summed into the channel total. */ unread?: number };
export type ChannelThread = { mail?: { subject: string; senders: string[] }; localAccount?: string; facebookProfile?: string; id: string; group?: boolean; accountId: string; name: string; avatar?: string; preview: string; /** ms since epoch */ timestamp: number; unread?: boolean; /** A conversation with someone the user never answered; listed under the "người lạ" tab. */ stranger?: boolean };
export type ChannelMessage = { sticker?: boolean; senderId?: string; id: string; sender: string; text: string; /** seconds or ms since epoch, as a string */ timestamp: string; self: boolean; reactionToken?: string; reactionIcons?: string; delivery?: 'sending' | 'failed' | 'preview'; kind?: 'file' | 'image'; /** Small inline photo as a data URL. */ image?: string; /** Raw email HTML; the view sanitizes it before rendering. */ html?: string; /** Mail only, from the mail server: sender/recipient addresses and attachment names (no bytes). */ mailInfo?: { from: string; to: string; attachments: { name: string; size: number }[] } };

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

export type ChannelController = {
  channel: ChannelId;
  label: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  error: string | null;
  accounts: ChannelAccount[];
  /** Threads of every account; the view filters by the selected account. */
  threads: ChannelThread[];
  /** Messages by `${accountId}:${threadId}`. */
  messages: Record<string, ChannelMessage[]>;
  loadingThread: string | null;
  /** False when the provider cannot send (read-only channel or expired reply window). */
  canSend: boolean;
  canSendThread?: (accountId: string, threadId: string) => boolean;
  composeHint?: string;
  /** Per-account override of `canSend`, for channels where some accounts are read-only and others are not. */
  canSendTo?: (accountId: string) => boolean;
  /** Show the "Tin nhắn / Tin nhắn người lạ" tabs (the channel fills `stranger` on its threads). */
  strangerTab?: boolean;
  /** The message box offers formatting; `send` then also receives the sanitized HTML. */
  richText?: boolean;
  /** Voice/video call from the conversation header (only where the channel can call). */
  call?: { canCall: (accountId: string) => boolean; start: (accountId: string, threadId: string, kind: 'voice' | 'video') => Promise<boolean> };
  /** The user looked at an account (or all accounts when null): its unread counter is cleared until something new arrives. */
  markSeen?: (accountId: string | null, threadId?: string) => void;
  refresh: () => Promise<void>;
  openThread: (accountId: string, threadId: string) => Promise<void>;
  send: (accountId: string, threadId: string, text: string, html?: string, typing?: boolean) => Promise<boolean>;
  /** Optional: attach and send a file (the inbox validates type and size first). */
  sendFile?: (accountId: string, threadId: string, file: File) => Promise<boolean>;
  removeAccount: (accountId: string) => Promise<void>;
  /** Called by the inbox while this channel is on screen (true) and when it is left (false); use it to start/stop polling. Must be a stable function. */
  setActive?: (active: boolean) => void;
  /** New-conversation form (new mail); when present the list header offers a compose button. */
  ComposeForm?: ComponentType<{ accountId: string | null; onDone: () => void; onCancel: () => void; onAddAccount?: () => void }>;
  /** Form shown in the "add account" dialog. Call onDone after the account was saved. */
  ConnectForm: ComponentType<{ onDone: () => void; onCancel: () => void }>;
};

export const messageKey = (accountId: string, threadId: string) => `${accountId}:${threadId}`;

/** Per-conversation choices the user made in the list menu (pin, mark unread, hide); keyed by `${accountId}|${threadId}`. */
export type ThreadPref = { pinned?: boolean; unread?: boolean; hiddenAt?: number; /** The user cleared the unread status at this time; it comes back with a newer message. */ readAt?: number };
export const threadPrefId = (thread: { accountId: string; localAccount?: string; id: string }) => `${thread.localAccount ?? thread.accountId}|${thread.id}`;
/** A hidden conversation comes back once it has something newer than the moment it was hidden. */
export const isHiddenThread = (pref: ThreadPref | undefined, timestamp: number) => !!pref?.hiddenAt && timestamp <= pref.hiddenAt;

/** Whether the list shows the unread status: marked unread by hand, or unread and not cleared since its latest message. */
export const isUnreadThread = (thread: ChannelThread, pref: ThreadPref | undefined) => !!pref?.unread || (!!thread.unread && !(pref?.readAt && thread.timestamp <= pref.readAt));

/** List order: pinned first, then unread, then the newest message first. */
export function compareThreads(prefs: Record<string, ThreadPref> | undefined) {
  const rank = (thread: ChannelThread) => { const pref = prefs?.[threadPrefId(thread)]; return (pref?.pinned ? 2 : 0) + (isUnreadThread(thread, pref) ? 1 : 0); };
  return (a: ChannelThread, b: ChannelThread) => rank(b) - rank(a) || b.timestamp - a.timestamp;
}
