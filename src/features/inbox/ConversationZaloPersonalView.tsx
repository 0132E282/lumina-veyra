import { ChannelOrderItem, useChannelOrder } from '@/features/inbox/channel-order';
import { useTelegramController } from '@/features/telegram/useTelegramController';
import { scopedZaloAttachment } from '@/features/inbox/zalo-attachment-scope';
import { makeVeyraThreadContext } from '@/features/agent/thread-context';
import { Icon } from '@/components/Icon';
import { cleanCallText } from '@/features/inbox/call-text';
import { ui } from '@/components/ui';
import { useThreadAgentContext } from '@/features/agent/useThreadAgentContext';
import { useDiscordController } from '@/features/discord/useDiscordController';
import { AccountPicker } from '@/features/inbox/AccountPicker';
import { BulkBar } from '@/features/inbox/BulkBar';
import { ChannelInbox } from '@/features/inbox/ChannelInbox';
import { PersonalLoginCard } from '@/features/inbox/PersonalLoginCard';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import { ConversationChatHeader } from '@/features/inbox/ChatHeaderTools';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { ChatName, ThreadMeta, chatAccount, chatScope, nicknameOf } from '@/features/inbox/ChatOrganizer';
import { legacyLinkText, messageUrls } from './MessageLinks';
import { ConversationAssets, type ChatAttachment } from '@/features/inbox/ConversationAssets';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationChatArea } from '@/features/inbox/ConversationChatArea';
import { ConversationChatInput } from '@/features/inbox/ConversationChatInput';
import { ConversationEmpty } from '@/features/inbox/ConversationEmpty';
import { ConversationLabels, LabelChip } from '@/features/inbox/ConversationLabels';
import { ConversationSidebarRight } from '@/features/inbox/ConversationSidebarRight';
import { ConversationTools } from '@/features/inbox/ConversationTools';
import { ExternalChatPanel, type ExternalCurrent } from '@/features/inbox/ExternalChatPanel';
import { GroupAvatar } from '@/features/inbox/GroupAvatar';
import { MessageFolders, type MessageFolder } from '@/features/inbox/MessageFolders';
import { NavBadge } from '@/features/inbox/NavBadge';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { LabelShortcuts, ThreadFilters, type ListFilters } from '@/features/inbox/ThreadFilters';
import { ThreadMenu, ThreadMoreButton, useThreadMenu, type ThreadMenuState } from '@/features/inbox/ThreadMenu';
import { LABELS as SEARCH_LABELS, UnifiedSearch } from '@/features/inbox/UnifiedSearch';
import { ZaloMessageBody } from '@/features/inbox/ZaloMessageBody';
import { isCaptionedImage } from '@/features/inbox/zalo-caption';
import { inboxSources, registerSources } from '@/features/inbox/ai-sources';
import type { ChannelController } from '@/features/inbox/channel';
import {
  compareThreads,
  isHiddenThread,
  isUnreadThread,
  threadPrefId,
  type ChannelAccount,
  type ThreadPref,
} from '@/features/inbox/channel';
import {
  CHAT_ACCEPT,
  FILE_DROP_HINT,
  FILE_TYPES_HINT,
  inspectFile,
  planFiles,
  skippedNote,
} from '@/features/inbox/chat-file';
import { timeLabel } from '@/features/inbox/chat-time';
import { messageCopy, saveImage } from '@/features/inbox/clipboard';
import { firstRanked, lastOwn, pinnedFirst } from '@/features/inbox/inbox-index';
import { labelsOf, toggleLabel, toggleLabelPin, useLabels, type InboxLabel } from '@/features/inbox/labels';
import { messageStatus } from '@/features/inbox/message-status.mjs';
import { openPopupChat, setInboxActiveChannel, setMainOpenChat } from '@/features/inbox/popup-chats';
import { scrollListToTop } from '@/features/inbox/scroll-top';
import { fold, rankResults, type SearchResult } from '@/features/inbox/search-text';
import { countsTowardBadge, countZaloUnread, mentionsAccount } from '@/features/inbox/unread-count';
import { markListRead, updatePref, useActiveThread, useThreadPreferences } from '@/features/inbox/thread-preferences';
import { useChannelEventFeed } from '@/features/inbox/useChannelEventFeed';
import { useChatReply } from '@/features/inbox/useChatReply';
import { useFileDrop } from '@/features/inbox/useFileDrop';
import { usePersistedDrafts } from '@/features/inbox/usePersistedDrafts';
import { openZaloForCall } from '@/features/inbox/zalo-call';
import { useLinkedInController } from '@/features/linkedin/useLinkedInController';
import { MailFolders } from '@/features/mail/MailFolders';
import { useMailController } from '@/features/mail/useMailController';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import { useMessengerController } from '@/features/messenger/useMessengerController';
import { deliveryVersion, readDelivery, subscribeDelivery } from '@/features/zalo/delivery-status.mjs';
import { byTimestamp } from '@/features/zalo/message-order.mjs';
import { invoke as zaloInvoke } from '@/features/zalo/transport';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { connectPanelLayout, shouldShowConnectPanel } from '@/features/inbox/connect-panel';
import { OPEN_CONVERSATION_EVENT, openAction, parseOpenTarget } from '@/features/inbox/open-conversation';
import { isZaloSystemPlaceholder } from '@/features/zalo/system-placeholder.mjs';
import { RECALL_ERRORS, RECALLED_TEXT, isRecalled, recallMessage, useRecalledVersion } from '@/features/inbox/recalled';
import { otherThreadView } from '@/features/zalo/other-accounts.mjs';
import { messageAreaState, touchUserActivity } from '@/features/zalo/user-activity.mjs';
import type { ReactNode } from 'react';
import { zaloPermissionThread } from '@/features/inbox/ai-thread-grant';
import { useThreadReadOnly } from '@/features/inbox/read-only';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

export type ZaloChatMessage = {
  senderId?: string;
  mentions?: { uid: string; pos: number; len: number }[];
  threadId: string;
  group: boolean;
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  self: boolean;
  accountId?: string;
  unsupported?: boolean;
  quotable?: boolean;
  replyTo?: { sender: string; text: string } | null;
  kind?: 'file' | 'image';
  /** Zalo confirmed it was recalled: the text becomes the recalled notice and the attachment is dropped. */
  recalled?: boolean;
};
type ThreadRef = Pick<ZaloChatMessage, 'threadId' | 'group'>;
type Thread = ThreadRef & {
  name: string;
  avatar?: string;
  /** Member portraits and count of a group without a picture (collage). */ avatars?: string[];
  members?: number;
  last?: ZaloChatMessage;
  replied?: boolean;
  accountId?: string;
};
// Per-conversation view settings kept on this device only (nothing is sent to the provider).
type Channel = 'all' | 'zalo' | 'messenger' | 'mail' | 'linkedin' | 'discord' | 'telegram';
const CHANNEL_NAMES: Record<Channel, string> = {
  all: 'Tất cả',
  zalo: 'Zalo',
  messenger: 'Messenger',
  mail: 'Mail',
  linkedin: 'LinkedIn',
  discord: 'Discord',
  telegram: 'Telegram',
};
type Props = {
  /** Friends by id, offered as conversations even before any message with them. */ friendNames?: Record<
    string,
    string
  >;
  accountAvatars: Record<string, string>;
  friends: string[] | null;
  otherAccounts: Record<
    string,
    { name: string | null; groups: { id: string; name: string | null }[]; messages: ZaloChatMessage[] }
  >;
  onLoadAllAccounts: () => void;
  otherThreads: Record<string, 'loading' | 'done'>;
  onOpenOtherThread: (account: string, threadKey: string, startedAt?: number) => void;
  /** Trạng thái nạp riêng từng hội thoại của tài khoản khác (khóa `<tài khoản>|<group|user>:<id>`). */
  accounts: { id: string; name: string | null; connected: boolean }[];
  selectedAccount: string | null;
  onSwitchAccount: (id: string) => void;
  onAddAccount: () => void;
  attachments: Record<string, ChatAttachment>;
  onDownloadAttachment: (thread: ThreadRef, messageId: string, account?: string) => Promise<void>;
  onLoadTextAttachment: (thread: ThreadRef, messageId: string, account: string) => Promise<string>;
  onLoadVideo: (thread: ThreadRef, messageId: string) => Promise<string>;
  verifiedGroups: string[];
  verifiedDirect: string[];
  directVerification: Record<string, string>;
  onVerifyDirect: (threadId: string) => Promise<void>;
  cacheStatus: 'loading' | 'ready' | 'none' | 'error';
  groups: { id: string; name: string | null }[];
  history: Record<string, 'loading' | 'partial' | 'error'>;
  onLoadHistory: (threadId: string) => Promise<void>;
  onSelectThread: (thread: ThreadRef) => void;
  onOpenSettings: () => void;
  /** Inline login panel; replaces the chat area content while set. */
  connectPanel?: ReactNode;
  /** Called when the user opens a conversation while the connect card is showing, so the card closes. */
  onDismissConnect?: () => void;
  accountName: string | null;
  accountAvatar: string | null;
  threadProfiles: Record<
    string,
    {
      gender?: 'male' | 'female';
      name?: string;
      image?: string;
      collage?: string[];
      members?: number;
      sendRestricted?: boolean;
    }
  >;
  status: string;
  messages: ZaloChatMessage[];
  notice: string | null;
  error: string | null;
  sending: boolean;
  onSend: (
    thread: ThreadRef,
    text: string,
    quoteId?: string,
    replyTo?: { sender: string; text: string },
    automated?: boolean,
    expectedAccount?: string,
  ) => Promise<boolean>;
  onSendFile: (thread: ThreadRef, file: File, width?: number, height?: number) => Promise<boolean>;
};
const LOGOS: Record<Exclude<Channel, 'all'>, string> = {
  messenger: '/brand-icons/messenger.svg',
  zalo: '/brand-icons/zalo.png',
  mail: '/brand-icons/gmail.png',
  discord: '/brand-icons/discord.svg',
  telegram: '/brand-icons/telegram.svg',
  linkedin: '/brand-icons/linkedin.png',
};
// ROW là group/thread: ThreadMoreButton và giờ của hội thoại (ThreadMeta) đổi theo hover của hàng.
const ROW = 'group/thread relative dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)';
const CHECK = 'pointer-events-none absolute top-1/2 left-3.5 z-1 m-0 size-4 -translate-y-1/2 accent-[#175cd3]';
const NOTE = 'm-0 px-[15px] py-3 text-[13px] text-[#667085]';
const THREAD =
  'flex w-full cursor-pointer items-center gap-[11px] border-0 border-b border-[#f2f4f7] px-4 py-3.5 text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#0068ff] max-[700px]:gap-2 max-[700px]:px-2 max-[700px]:py-3 dark:border-(--line) [&_svg]:flex-none [&_svg]:text-[#667085]';
const THREAD_ON = 'bg-[#eff6ff] dark:bg-(--blue-soft) dark:text-(--blue) dark:hover:bg-(--raised)';
const THREAD_OFF =
  'bg-transparent hover:bg-[#eff6ff] dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)';
const SHELL =
  'group/shell m-0 grid h-full min-h-0 w-full grid-rows-[minmax(0,1fr)] overflow-hidden rounded-none border-0 bg-white transition-[grid-template-columns] duration-[220ms] ease-[ease] max-[920px]:h-auto max-[920px]:min-h-screen max-[920px]:grid-rows-[auto_minmax(450px,1fr)_auto] max-[920px]:overflow-visible motion-reduce:transition-none dark:bg-(--base) dark:text-(--ink)';
const SHELL_COLS =
  'grid-cols-[225px_340px_minmax(260px,1fr)_330px] min-[921px]:max-[1250px]:grid-cols-[180px_260px_minmax(200px,1fr)_clamp(240px,24vw,300px)] max-[920px]:grid-cols-[minmax(130px,35%)_minmax(0,1fr)]';
const SHELL_COLS_NO_PANEL =
  'grid-cols-[225px_340px_minmax(260px,1fr)_0px] min-[921px]:max-[1250px]:grid-cols-[180px_260px_minmax(200px,1fr)_0px] max-[920px]:grid-cols-[minmax(130px,35%)_minmax(0,1fr)]';
const NAV =
  'min-w-0 overflow-y-auto border-r border-[#e6eaf1] bg-[#f9fbfd] px-2.5 py-4 min-[921px]:max-[1250px]:px-[9px] max-[920px]:col-span-full max-[920px]:border-b max-[920px]:border-b-[#e6eaf1] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)';
const NAV_ITEM =
  'flex min-h-[46px] w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-3 py-2 text-left text-sm! focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0068ff] min-[921px]:max-[1250px]:gap-2 min-[921px]:max-[1250px]:px-2 max-[920px]:w-auto dark:hover:bg-(--raised)';
const NAV_ITEM_IDLE = 'text-[#344054]! dark:text-(--ink)! dark:hover:text-(--blue)!';
const NAV_ITEM_ACTIVE =
  'bg-[#e7f1ff] font-semibold! text-[#0068ff]! dark:bg-(--blue-soft) dark:text-(--blue)! dark:hover:text-(--blue)!';
const CHAT_MAIN =
  '@container relative flex min-h-0 min-w-0 flex-col border-r border-[#e6eaf1] bg-[#eaedf0] max-[920px]:min-h-[450px] dark:bg-(--base)';
const STATUS =
  'm-0 border-b border-[#e6eaf1] bg-[#f8fafc] px-3.5 py-[9px] text-xs leading-[1.45] text-[#475467] dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)';
const STATUS_BUTTON = 'cursor-pointer border-0 bg-transparent p-0 text-[#175cd3]! underline [font:inherit]!';
const keyOf = (chatMessage: ZaloChatMessage) =>
  `${chatMessage.accountId ? `${chatMessage.accountId}:` : ''}${chatMessage.group ? 'group' : 'user'}:${chatMessage.threadId}`;
function directVerificationMessage(code: string | undefined) {
  switch (code) {
    case 'DIRECT_BLOCKED':
      return 'Zalo báo liên hệ đang bị chặn.';
    case 'DIRECT_UNAVAILABLE':
      return 'Zalo báo liên hệ không khả dụng.';
    case 'DIRECT_INCOMPLETE':
      return 'Zalo chưa trả profile đầy đủ để xác minh. Hãy thử lại sau.';
    case 'DIRECT_IDENTITY':
      return 'Zalo chưa trả profile khớp với hội thoại.';
    case 'DIRECT_FORMAT':
      return 'Zalo trả profile chưa đúng định dạng.';
    case 'DIRECT_TIMEOUT':
      return 'Zalo phản hồi xác minh quá chậm.';
    case 'DIRECT_SESSION':
      return 'Phiên Zalo đã thay đổi; hãy kết nối lại.';
    case 'DIRECT_LOCAL':
      return 'Không thể xác minh hội thoại từ dữ liệu cục bộ hoặc phiên hiện tại.';
    default:
      return 'Không tải được profile từ Zalo. Kiểm tra kết nối.';
  }
}
function threadName(chatMessage: ZaloChatMessage) {
  return chatMessage.group
    ? `Nhóm ${chatMessage.threadId}`
    : chatMessage.self
      ? `Hội thoại ${chatMessage.threadId}`
      : chatMessage.sender || `Hội thoại ${chatMessage.threadId}`;
}

// Keep the event feed alive across workspace navigation without rendering a hidden conversation.
// Remembers "all accounts" vs one account across remounts (e.g. returning from Settings); resets with the app session.
let rememberedViewAll: boolean | null = null;

export function ConversationZaloPersonalView({ visible = true, ...props }: Props & { visible?: boolean }) {
  const { messages, selectedAccount } = props;
  const messenger = useMessengerController();
  const mail = useMailController();
  const linkedin = useLinkedInController();
  const discord = useDiscordController();
  const telegram = useTelegramController();
  // This view stays mounted, so API channels with an account keep refreshing off screen and new messages still notify.
  const pageCount = messenger.accounts.filter((account) => !isPersonalAccountId(account.id)).length;
  const setMessengerBackground = messenger.setBackground;
  const setMailBackground = mail.setBackground;
  const mailCount = mail.accounts.length;
  useEffect(() => {
    // Loads the pages itself on mount; polling only starts once a page exists.
    setMessengerBackground?.(true);
    return () => setMessengerBackground?.(false);
  }, [pageCount > 0, setMessengerBackground]);
  useEffect(() => {
    if (!mailCount) return;
    setMailBackground?.(true);
    return () => setMailBackground?.(false);
  }, [mailCount > 0, setMailBackground]);
  useLayoutEffect(
    () => registerSources(() => inboxSources(props, [messenger, linkedin, discord, telegram, mail])),
    [
      messages,
      selectedAccount,
      props.accounts,
      props.groups,
      props.threadProfiles,
      props.friends,
      props.friendNames,
      props.attachments,
      props.status,
      props.verifiedDirect,
      props.verifiedGroups,
      props.onSend,
      messenger.accounts,
      messenger.threads,
      messenger.messages,
      linkedin.accounts,
      linkedin.threads,
      linkedin.messages,
      discord.accounts,
      discord.threads,
      discord.messages,
      telegram.accounts, telegram.threads, telegram.messages,
      mail.accounts,
      mail.threads,
      mail.messages,
    ],
  );
  useChannelEventFeed(
    { messenger, mail, linkedin, discord },
    {
      messages,
      accountId: selectedAccount ?? null,
      threadName,
      accountName: (id) => props.accounts.find((item) => item.id === id)?.name,
      threadAvatar: (chatMessage) =>
        props.threadProfiles[`${chatMessage.group ? 'group' : 'user'}:${chatMessage.threadId}`]?.image ||
        (!chatMessage.group ? props.accountAvatars[chatMessage.threadId] : undefined),
    },
  );
  return visible ? (
    <ConversationTools>
      <InboxContent {...props} messenger={messenger} mail={mail} linkedin={linkedin} discord={discord} telegram={telegram} />
    </ConversationTools>
  ) : null;
}

type AccountBadge = { title: string; name: string; image?: string; avatarKey: string };
type ZaloThreadRowProps = {
  item: Thread;
  id: string;
  pref: ThreadPref | undefined;
  labels: InboxLabel[];
  active: boolean;
  selecting: boolean;
  checked: boolean;
  accountBadge: AccountBadge | null;
  nameScope: string | undefined;
  menu: ThreadMenuState;
  onOpen: () => void;
  onToggleChecked: () => void;
  onDeselect: () => void;
  onManageLabels: () => void;
  historyState?: 'loading' | 'partial' | 'error';
};
// One Zalo conversation in the list: open on click, select/menu on the row, preferences only change what Lumina shows.
function ZaloThreadRow({
  item,
  id,
  pref,
  labels,
  active,
  selecting,
  checked,
  accountBadge,
  nameScope,
  menu,
  onOpen,
  onToggleChecked,
  onDeselect,
  onManageLabels,
  historyState,
}: ZaloThreadRowProps) {
  function handleRowSelectToggle(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onToggleChecked();
  }
  function handleRowContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    menu.open(id, { bottom: event.clientY, right: event.clientX + 190 });
  }
  function handleHidden() {
    if (active) onDeselect();
  }
  return (
    <div
      className={ROW + (selecting ? ' cursor-pointer [&>button]:pl-10' : '')}
      onClickCapture={selecting ? handleRowSelectToggle : undefined}
      onContextMenu={handleRowContextMenu}
    >
      {selecting && (
        <input
          type="checkbox"
          className={CHECK}
          checked={checked}
          onChange={() => {}}
          aria-label={`Chọn ${item.name}`}
        />
      )}
      <button
        type="button"
        className={THREAD + ' ' + (active ? THREAD_ON : THREAD_OFF)}
        aria-pressed={active}
        onClick={onOpen}
      >
        <span className="relative flex-none">
          {item.group && !item.avatar ? (
            <GroupAvatar images={item.avatars} count={item.members} />
          ) : (
            <ConversationAvatar key={item.avatar || item.name} name={item.name} image={item.avatar} />
          )}
          {accountBadge && (
            <span
              className="absolute -right-1 -bottom-1 rounded-full border-[1.5px] border-white bg-white leading-[0] shadow-[0_0_0_1px_rgb(16_24_40/10%)] [&_[data-avatar]]:size-[15px]! [&_[data-avatar]]:text-[8px]!"
              title={accountBadge.title}
            >
              <ConversationAvatar key={accountBadge.avatarKey} name={accountBadge.name} image={accountBadge.image} />
            </span>
          )}
        </span>
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex min-w-0 items-center gap-1">
            <span
              className={
                'min-w-0 flex-[0_1_auto] overflow-hidden text-base text-ellipsis whitespace-nowrap ' +
                (pref?.unread ? 'font-bold text-(--ink)' : 'font-medium text-[#101828] dark:text-(--ink)')
              }
            >
              <ChatName name={item.name} scope={nameScope} />
              {item.group && (
                <span
                  className="ml-1.5 flex-none rounded-lg bg-[#eaf2ff] px-1.5 text-[11px] leading-4 font-semibold text-[#0b5cd5]"
                  title="Nhóm"
                >
                  Nhóm
                </span>
              )}
            </span>
            {labels.length > 0 && (
              <span className="flex min-w-0 flex-[0_1_auto] gap-1 overflow-hidden">
                {labels.slice(0, 3).map((label) => (
                  <LabelChip key={label.id} label={label} />
                ))}
              </span>
            )}
          </span>
          <span
            className={
              'overflow-hidden text-sm text-ellipsis whitespace-nowrap [&_svg]:inline-block [&_svg]:align-[-2px] ' +
              (pref?.unread ? 'font-bold text-(--ink)' : 'text-[#667085] dark:text-(--muted)')
            }
          >
            {item.last ? (
              <>
                {item.last.self ? 'Bạn: ' : ''}
                {item.last.kind === 'file' && item.last.text === 'voice.m4a' ? (
                  <>
                    <Icon name="mic" size={14} /> Tin nhắn thoại
                  </>
                ) : item.last.text === '[Tệp Zalo chưa được hỗ trợ]' || item.last.kind === 'file' ? (
                  <>
                    <Icon name="paperclip" size={14} /> {item.last.kind === 'file' ? item.last.text : 'Tệp đính kèm'}
                  </>
                ) : item.last.kind === 'image' ? (
                  <>
                    <Icon name="media" size={14} /> {item.last.text}
                  </>
                ) : (
                  cleanCallText(legacyLinkText(item.last.text))
                )}
              </>
            ) : historyState === 'partial' ? (
              'Chưa có tin nhắn'
            ) : (
              'Chọn để tải tin nhắn'
            )}
          </span>
        </span>
        <ThreadMeta
          time={item.last ? timeLabel(item.last.timestamp) : ''}
          pinned={pref?.pinned}
          unread={pref?.unread}
        />
      </button>
      <ThreadMoreButton
        expanded={menu.openId === id}
        onClick={(event) => menu.toggle(id, event.currentTarget.getBoundingClientRect())}
      />
      {menu.openId === id && (
        <ThreadMenu
          id={id}
          pref={pref}
          menu={menu}
          onPref={updatePref}
          onHidden={handleHidden}
          onManageLabels={onManageLabels}
        />
      )}
    </div>
  );
}

// Info panel of the open conversation of a chat channel; labels and names come from Lumina's own stores.
function ExternalPanelHost({
  external,
  owners,
  current,
  labelState,
  onManageLabels,
  open,
  headingHeight,
}: {
  external: ChannelController;
  owners: ReadonlyMap<string, ChannelAccount>;
  current: ExternalCurrent | null;
  labelState: ReturnType<typeof useLabels>;
  onManageLabels: () => void;
  open: boolean;
  headingHeight: number;
}) {
  const thread = current?.thread;
  const threadKey = thread ? threadPrefId(thread) : '';
  return (
    <ExternalChatPanel
      loadPins={external.loadPins}
      members={thread ? external.members?.[`${thread.accountId}:${thread.id}`] : undefined}
      scope={
        thread
          ? chatScope(
              chatAccount(external.channel, thread.accountId, owners.get(thread.accountId)?.backgroundId),
              thread.id,
            )
          : undefined
      }
      current={current}
      channelLabel={external.label}
      accountName={thread ? owners.get(thread.accountId)?.name || thread.accountId : ''}
      labels={thread ? labelsOf(labelState, threadKey) : []}
      onRemoveLabel={(labelId) => thread && toggleLabel(threadKey, labelId)}
      onManageLabels={onManageLabels}
      open={open}
      headingHeight={headingHeight}
    />
  );
}

const EXTERNAL_CHANNELS = ['messenger', 'mail', 'linkedin', 'discord', 'telegram'] as const;
type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number];
type Controllers = Record<ExternalChannel, ChannelController>;
function InboxContent({
  friendNames,
  messenger,
  mail,
  linkedin,
  discord,
  telegram,
  accountAvatar,
  accountAvatars,
  friends,
  otherAccounts,
  onLoadAllAccounts,
  otherThreads,
  onOpenOtherThread,
  accounts,
  selectedAccount,
  onSwitchAccount,
  onAddAccount,
  attachments,
  onDownloadAttachment,
  onLoadTextAttachment,
  onLoadVideo,
  verifiedGroups,
  verifiedDirect,
  directVerification,
  onVerifyDirect,
  cacheStatus,
  groups,
  history,
  onLoadHistory,
  onSelectThread,
  onOpenSettings,
  connectPanel,
  onDismissConnect,
  threadProfiles,
  status,
  messages,
  notice,
  error,
  sending,
  onSend,
  onSendFile,
}: Props & Controllers) {
  const [selected, setSelected] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const [channel, setChannel] = useState<Channel>('zalo');
  const [viewAll, setViewAllState] = useState(rememberedViewAll ?? accounts.length > 1);
  const setViewAll = (value: boolean) => {
    rememberedViewAll = value;
    setViewAllState(value);
  };
  // Từ 2 tài khoản trở lên, danh sách gộp tin của tất cả tài khoản ngay khi mở; chọn một tài khoản để xem riêng.
  const autoAll = useRef(rememberedViewAll !== null || accounts.length > 1);
  useEffect(() => {
    if (!autoAll.current && accounts.length > 1) {
      autoAll.current = true;
      setViewAll(true);
    }
  }, [accounts.length]);
  const prefs = useThreadPreferences();
  const [unread, setUnread] = useState(false);
  const [groupOnly, setGroupOnly] = useState(false);
  const [mentionOnly, setMentionOnly] = useState(false);
  const labelState = useLabels();
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [labelManager, setLabelManager] = useState(false);
  const activeLabels = useMemo(
    () => new Set(labelState.labels.filter((label) => selectedLabels.includes(label.id)).map((label) => label.id)),
    [selectedLabels, labelState.labels],
  );
  const matchesLabel = useMemo(
    () => (id: string) => !activeLabels.size || !!labelState.assigned[id]?.some((label) => activeLabels.has(label)),
    [activeLabels, labelState.assigned],
  );
  const menu = useThreadMenu();
  const [tab, setTab] = useState<MessageFolder>('messages');
  const showAll = channel === 'all' || (channel === 'zalo' && viewAll);
  const supported = channel === 'zalo' || channel === 'all';
  const chatUnread = useMemo(() => {
    const counts = new Map<string, number>();
    for (const controller of [messenger, linkedin, discord, telegram]) {
      for (const thread of controller.threads) {
        const pref = prefs[threadPrefId(thread)];
        if (!isUnreadThread(thread, pref) || isHiddenThread(pref, thread.timestamp)) continue;
        // Untagged group messages stay unread in the list but do not raise the badge number.
        if (!countsTowardBadge(thread)) continue;
        const key = controller.channel + ':' + thread.accountId;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        counts.set(controller.channel, (counts.get(controller.channel) ?? 0) + 1);
      }
    }
    return counts;
  }, [messenger.threads, linkedin.threads, discord.threads, telegram.threads, prefs]);
  const externalUnread = (id: ExternalChannel) =>
    id === 'mail'
      ? mail.accounts.reduce((count, account) => count + (account.unread ?? 0), 0)
      : (chatUnread.get(id) ?? 0);
  const controllers: Controllers = { messenger, mail, linkedin, discord, telegram };
  const external = channel === 'all' || channel === 'zalo' ? null : controllers[channel];
  const [focus, setFocus] = useState<{
    channel: ExternalChannel;
    accountId: string;
    threadId: string;
    nonce: number;
  } | null>(null);
  // Newest conversations of the other channels, shown above the Zalo list in "Tất cả tin nhắn".
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try {
      return localStorage.getItem('inbox-nav-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleNav = () =>
    setNavCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem('inbox-nav-collapsed', next ? '1' : '0');
      } catch {
        /* Storage is optional. */
      }
      return next;
    });
  // ---- search across Zalo, Messenger, Mail, LinkedIn and Discord ----
  useEffect(() => {
    setInboxActiveChannel(channel);
    return () => setInboxActiveChannel(null);
  }, [channel]);
  const [query, setQuery] = useState('');
  const [contentHits, setContentHits] = useState<
    { channel: string; accountId: string; threadId: string; snippet: string }[]
  >([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || !isTauri()) {
      setContentHits([]);
      setSearching(false);
      return;
    }
    let active = true;
    setContentHits([]);
    setSearching(true);
    async function runContentSearch() {
      try {
        const hits = await invoke<typeof contentHits>('chat_search', { query: trimmed });
        if (active) setContentHits(hits);
      } catch {
        if (active) setContentHits([]);
      } finally {
        if (active) setSearching(false);
      }
    }
    const timer = setTimeout(runContentSearch, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);
  const groupNames = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups]);
  const searchActive = !!query.trim();
  const everything = useMemo(() => {
    if (!searchActive) return [];
    const others = Object.entries(otherAccounts).flatMap(([accountId, snapshot]) =>
      snapshot.messages.map((chatMessage) => ({ ...chatMessage, accountId })),
    );
    return [...messages, ...others].sort(byTimestamp);
  }, [messages, otherAccounts, searchActive]);
  const owners = useMemo(
    () => ({
      messenger: new Map(messenger.accounts.map((account) => [account.id, account])),
      mail: new Map(mail.accounts.map((account) => [account.id, account])),
      linkedin: new Map(linkedin.accounts.map((account) => [account.id, account])),
      discord: new Map(discord.accounts.map((account) => [account.id, account])),
      telegram: new Map(telegram.accounts.map((account) => [account.id, account])),
    }),
    [messenger.accounts, mail.accounts, linkedin.accounts, discord.accounts, telegram.accounts],
  );
  // Zalo conversations of the in-memory messages with every text folded once, so a keystroke only runs `includes`.
  const zaloSearchIndex = useMemo(() => {
    const index = new Map<
      string,
      {
        name: string;
        foldedName: string;
        accountId: string;
        last?: ZaloChatMessage;
        texts: { message: ZaloChatMessage; folded: string }[];
      }
    >();
    for (const chatMessage of everything) {
      const key = keyOf(chatMessage);
      const item = index.get(key) ?? {
        name: chatMessage.group
          ? groupNames.get(chatMessage.threadId) || `Nhóm ${chatMessage.threadId}`
          : `Hội thoại ${chatMessage.threadId}`,
        foldedName: '',
        accountId: chatMessage.accountId ?? selectedAccount ?? 'zalo',
        texts: [],
      };
      if (!chatMessage.group && !chatMessage.self && chatMessage.sender) item.name = chatMessage.sender;
      item.last = chatMessage;
      if (!chatMessage.unsupported && chatMessage.text)
        item.texts.push({ message: chatMessage, folded: fold(chatMessage.text) });
      index.set(key, item);
    }
    for (const item of index.values()) item.foldedName = fold(item.name);
    return index;
  }, [everything, groupNames, selectedAccount]);
  const results = useMemo<SearchResult[]>(() => {
    const trimmed = fold(query.trim());
    if (!trimmed) return [];
    const found = new Map<string, SearchResult>();
    const keepBestResult = (result: SearchResult) => {
      const existing = found.get(result.key);
      if (!existing || (existing.match === 'text' && result.match === 'name')) found.set(result.key, result);
    };
    // Zalo: the conversations and messages held in memory
    for (const [key, item] of zaloSearchIndex) {
      const nickname = nicknameOf('zalo:' + item.accountId, key);
      const byName = item.foldedName.includes(trimmed) || fold(nickname).includes(trimmed);
      let shown = byName ? item.last : undefined;
      // The newest message that matches.
      if (!byName)
        for (let at = item.texts.length - 1; at >= 0 && !shown; at--)
          if (item.texts[at]!.folded.includes(trimmed)) shown = item.texts[at]!.message;
      if (!shown) continue;
      keepBestResult({
        key: `zalo:${key}`,
        channel: 'zalo',
        accountId: item.accountId,
        threadId: shown.threadId,
        name: nickname || item.name,
        preview: cleanCallText(shown.text),
        timestamp:
          Number(shown.timestamp) > 0
            ? Number(shown.timestamp) < 1e12
              ? Number(shown.timestamp) * 1000
              : Number(shown.timestamp)
            : 0,
        unread: false,
        match: byName ? 'name' : 'text',
        zaloKey: key,
      });
    }
    // The other channels: titles and previews of the loaded conversations, plus messages found in the database
    const personalOwner = (accountId: string) => owners.messenger.get(accountId)?.backgroundId;
    const byId = new Map<string, (typeof messenger.threads)[number]>();
    for (const channelId of EXTERNAL_CHANNELS) {
      for (const thread of controllers[channelId].threads) {
        if (channelId === 'messenger' && contentHits.length)
          byId.set(threadPrefId({ accountId: thread.accountId, id: thread.id }), thread);
        const nickname = nicknameOf(
          chatAccount(channelId, thread.accountId, personalOwner(thread.accountId)),
          thread.id,
        );
        const byName = fold(thread.name).includes(trimmed) || fold(nickname).includes(trimmed);
        if (!byName && !fold(thread.preview).includes(trimmed)) continue;
        keepBestResult({
          key: `${channelId}:${thread.accountId}:${thread.id}`,
          channel: channelId,
          accountId: thread.accountId,
          threadId: thread.id,
          name: nickname || thread.name,
          preview: cleanCallText(thread.preview),
          ...(thread.avatar ? { avatar: thread.avatar } : {}),
          timestamp: thread.timestamp,
          unread: !!thread.unread,
          match: byName ? 'name' : 'text',
        });
      }
    }
    for (const hit of contentHits) {
      const thread = byId.get(threadPrefId({ id: hit.threadId, accountId: hit.accountId }));
      if (!thread) continue;
      keepBestResult({
        key: `messenger:${thread.accountId}:${thread.id}`,
        channel: 'messenger',
        accountId: thread.accountId,
        threadId: thread.id,
        name:
          nicknameOf(chatAccount('messenger', thread.accountId, personalOwner(thread.accountId)), thread.id) ||
          thread.name,
        preview: hit.snippet,
        ...(thread.avatar ? { avatar: thread.avatar } : {}),
        timestamp: thread.timestamp,
        unread: !!thread.unread,
        match: 'text',
      });
    }
    // Đang ở kênh nào thì chỉ tìm trong kênh đó; "Tất cả tin nhắn" mới tìm mọi kênh.
    return rankResults([...found.values()].filter((result) => channel === 'all' || result.channel === channel)).slice(
      0,
      60,
    );
  }, [
    channel,
    query,
    contentHits,
    zaloSearchIndex,
    owners,
    messenger.threads,
    mail.threads,
    linkedin.threads,
    discord.threads,
    telegram.threads,
  ]);
  // Bấm thẻ thông báo tin mới: chọn kênh, tài khoản và hội thoại của tin đó (giống bấm hàng trong danh sách).
  const [pendingZalo, setPendingZalo] = useState<{ accountId: string; key: string; nonce: number } | null>(null);
  const openFromNotice = useRef<(detail: unknown) => void>(() => undefined);
  openFromNotice.current = (detail) => {
    const target = parseOpenTarget(detail);
    if (!target) return;
    const action = openAction(target);
    setQuery('');
    resetFilters();
    stopSelecting();
    setConnectFor(null);
    setPrivateChat(undefined);
    setSelected('');
    if (action.kind === 'zalo') {
      setFocus(null);
      setChannel('zalo');
      setViewAll(false);
      setPendingZalo({ accountId: action.accountId, key: action.key, nonce: Date.now() });
      if (action.accountId !== selectedAccount) onSwitchAccount(action.accountId);
      return;
    }
    setPendingZalo(null);
    const listed = controllers[action.channel].threads.find(
      (thread) => thread.accountId === action.accountId && thread.id === action.threadId,
    );
    if (listed) {
      updatePref(threadPrefId(listed), { unread: false, readAt: Date.now() });
      controllers[action.channel].markSeen?.(action.accountId, action.threadId);
    }
    setExternalAccount((previous) => ({ ...previous, [action.channel]: null }));
    setExternalSpace((previous) => ({ ...previous, [action.channel]: null }));
    setFocus({ channel: action.channel, accountId: action.accountId, threadId: action.threadId, nonce: Date.now() });
    setTab(listed?.stranger ? 'strangers' : 'messages');
    setChannel(action.channel);
  };
  useEffect(() => {
    const listener = (event: Event) => openFromNotice.current((event as CustomEvent).detail);
    window.addEventListener(OPEN_CONVERSATION_EVENT, listener);
    return () => window.removeEventListener(OPEN_CONVERSATION_EVENT, listener);
  }, []);
  function pickResult(result: SearchResult) {
    setQuery('');
    setSelectedLabels([]);
    setUnread(false);
    setGroupOnly(false);
    setMentionOnly(false);
    if (result.channel === 'zalo') {
      setChannel('all');
      setTab(threads.some(([key, thread]) => key === result.zaloKey && isStranger(thread)) ? 'strangers' : 'messages');
      setSelected(result.zaloKey ?? '');
      return;
    }
    setExternalAccount((previous) => ({ ...previous, [result.channel]: null }));
    setFocus({ channel: result.channel, accountId: result.accountId, threadId: result.threadId, nonce: Date.now() });
    setTab(
      result.channel === 'messenger' &&
        messenger.threads.some(
          (thread) => thread.accountId === result.accountId && thread.id === result.threadId && thread.stranger,
        )
        ? 'strangers'
        : 'messages',
    );
    setChannel(result.channel);
    setSelected('');
  }
  const searchBox = (
    <UnifiedSearch
      scope={channel === 'all' ? undefined : SEARCH_LABELS[channel]}
      query={query}
      onQuery={setQuery}
      results={results}
      searching={searching}
      onPick={pickResult}
      onExpandNav={navCollapsed ? toggleNav : undefined}
    />
  );

  const crossThreads = useMemo(() => {
    const compare = compareThreads(prefs);
    const channels = {
      messenger: messenger.threads,
      mail: mail.threads,
      linkedin: linkedin.threads,
      discord: discord.threads,
      telegram: telegram.threads,
    };
    function* visible() {
      for (const channel of EXTERNAL_CHANNELS) {
        for (const thread of channels[channel]) {
          const id = threadPrefId(thread);
          if (
            thread.space ||
            isHiddenThread(prefs[id], thread.timestamp) ||
            !!thread.stranger !== (tab === 'strangers')
          )
            continue;
          if (!matchesLabel(id)) continue;
          if (unread && !isUnreadThread(thread, prefs[id])) continue;
          if (groupOnly && !thread.group) continue;
          if (mentionOnly && !thread.mentioned) continue;
          yield { channel, thread };
        }
      }
    }
    return firstRanked(visible(), 30, (left, right) => compare(left.thread, right.thread));
  }, [
    messenger.threads,
    mail.threads,
    linkedin.threads,
    discord.threads,
    telegram.threads,
    prefs,
    tab,
    unread,
    groupOnly,
    mentionOnly,
    matchesLabel,
  ]);
  const [externalAccount, setExternalAccount] = useState<Record<string, string | null>>({});
  const [externalSpace, setExternalSpace] = useState<Record<string, string | null>>({});
  const [connectFor, setConnectFor] = useState<ExternalChannel | null>(null);
  useEffect(() => setConnectFor(null), [channel]);
  useEffect(() => {
    // Only refreshes accounts the user already opened; never loads the others.
    if (showAll) onLoadAllAccounts();
  }, [showAll, accounts.length]);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [externalCurrent, setExternalCurrent] = useState<ExternalCurrent | null>(null);
  const [drafts, setDrafts] = usePersistedDrafts('zalo:' + (selectedAccount ?? ''));
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const zaloList = useRef<HTMLElement>(null);
  // Another account or filter is a different list: show it from its top.
  useEffect(() => {
    scrollListToTop(zaloList.current);
  }, [selectedAccount, showAll, tab, unread, groupOnly]);
  const [preparing, setPreparing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chatHeader = useRef<HTMLElement>(null);
  const [chatHeaderHeight, setChatHeaderHeight] = useState(72);
  const connected = status === 'Đã kết nối · thử nghiệm';
  const loading =
    status === 'Đang tạo mã QR…' || status === 'Đã quét, chờ xác nhận' || status === 'Đang khôi phục kết nối…';
  // Keep the last error while reconnecting so the banner does not vanish and reappear (layout jump).
  const [lastError, setLastError] = useState('');
  useEffect(() => {
    if (connected) setLastError('');
    else if (error) setLastError(error);
  }, [connected, error]);
  const bannerText = error || (loading && !connected ? lastError : '');
  const accountNames = useMemo(() => new Map(accounts.map((item) => [item.id, item.name])), [accounts]);
  const nameOfAccount = (id: string) => accountNames.get(id) || otherAccounts[id]?.name || `Tài khoản …${id.slice(-4)}`;
  // "All accounts" is read-only for accounts other than the connected one: their cached messages are tagged so keys never collide.
  // Ở "Tất cả tài khoản" chỉ hiện hội thoại của tài khoản đang kết nối; tài khoản chưa kết nối (Kết nối lại) bị ẩn.
  const connectedIds = useMemo(
    () => new Set(accounts.filter((item) => item.connected).map((item) => item.id)),
    [accounts],
  );
  const otherSnapshots = useMemo(
    () => Object.entries(otherAccounts).filter(([id]) => id !== selectedAccount && (!showAll || connectedIds.has(id))),
    [otherAccounts, selectedAccount, showAll, connectedIds],
  );
  const recalledVersion = useRecalledVersion();
  const visibleMessages = useMemo(() => {
    if (!supported) return [];
    // Recalled messages keep their place in history but lose their content; thread previews use the same text.
    const withRecalls = (items: ZaloChatMessage[], account: string | undefined) =>
      items
        .filter((message) => !isZaloSystemPlaceholder(message.text))
        .map((message): ZaloChatMessage => {
          if (!isRecalled(message.accountId ?? account, message.group, message.threadId, message.id)) return message;
          const { kind: _kind, replyTo: _replyTo, ...rest } = message;
          return { ...rest, text: RECALLED_TEXT, recalled: true, quotable: false, unsupported: false };
        });
    if (!showAll) return withRecalls(messages, selectedAccount ?? undefined);
    const own = connected ? withRecalls(messages, selectedAccount ?? undefined) : [];
    const others = otherSnapshots.flatMap(([id, snapshot]) =>
      withRecalls(
        snapshot.messages.map((message) => ({ ...message, accountId: id })),
        id,
      ),
    );
    return [...own, ...others].sort(byTimestamp);
    // recalledVersion: a recall confirmed by Zalo must refresh the derived list.
  }, [supported, showAll, messages, otherSnapshots, connected, selectedAccount, recalledVersion]);
  const visibleGroups = useMemo(
    () =>
      !supported
        ? []
        : !showAll
          ? groups
          : [
              ...(connected ? groups : []),
              ...otherSnapshots.flatMap(([id, snapshot]) =>
                snapshot.groups.map((group) => ({ ...group, accountId: id })),
              ),
            ],
    [supported, showAll, groups, otherSnapshots, connected],
  );
  const { threads, byKey, conversations } = useMemo(() => {
    const items = new Map<string, Thread>();
    const conversations = new Map<string, ZaloChatMessage[]>();
    // Friends come first in the map, which puts them last in the list: they show only below the conversations that have messages.
    if (!showAll)
      for (const [id, name] of Object.entries(friendNames ?? {}))
        items.set(`user:${id}`, { threadId: id, group: false, name });
    for (const group of visibleGroups) {
      const owner = (group as { accountId?: string }).accountId;
      items.set(`${owner ? `${owner}:` : ''}group:${group.id}`, {
        threadId: group.id,
        group: true,
        name: group.name || `Nhóm ${group.id}`,
        ...(owner ? { accountId: owner } : {}),
      });
    }
    for (const message of visibleMessages) {
      const key = keyOf(message);
      const bucket = conversations.get(key);
      if (bucket) bucket.push(message);
      else conversations.set(key, [message]);
      const previous = items.get(key);
      items.delete(key);
      items.set(key, {
        threadId: message.threadId,
        group: message.group,
        last: message,
        replied: previous?.replied || message.self,
        ...(message.accountId ? { accountId: message.accountId } : {}),
        name: message.group
          ? previous?.name || threadName(message)
          : !message.self
            ? threadName(message)
            : previous?.name || threadName(message),
      });
    }
    const threads = Array.from(items.entries())
      .map(([key, item]): [string, Thread] => {
        const profile = !item.accountId ? threadProfiles[key] : undefined;
        // Cuộc trò chuyện với chính một tài khoản đã lưu trong Lumina thì hiện tên tài khoản đó.
        const ownName = !item.group ? accountNames.get(item.threadId) : undefined;
        return [
          key,
          {
            ...item,
            name: ownName || profile?.name || item.name,
            avatar: profile?.image || (!item.group ? accountAvatars[item.threadId] : undefined),
            avatars: profile?.collage,
            members: profile?.members,
          },
        ];
      })
      .reverse();
    return { threads, byKey: new Map(threads), conversations };
  }, [visibleGroups, visibleMessages, threadProfiles, accountNames, accountAvatars]);
  const friendSet = useMemo(() => (friends ? new Set(friends) : null), [friends]);
  // A stranger is a direct chat with someone outside the friends list (only known once the list has loaded).
  const isStranger = (thread: Thread) =>
    !thread.group &&
    !thread.accountId &&
    !thread.replied &&
    !!thread.last &&
    !!friendSet &&
    thread.threadId !== selectedAccount &&
    !friendSet.has(thread.threadId);
  const prefKey = (key: string, thread: Thread) =>
    `${thread.accountId ?? selectedAccount ?? ''}|${thread.accountId ? (thread.group ? 'group:' : 'user:') + thread.threadId : key}`;
  const lastAt = (thread: Thread) => {
    const count = Number(thread.last?.timestamp);
    return count > 0 ? (count < 1e12 ? count * 1000 : count) : 0;
  };
  // A hidden conversation comes back as soon as it gets a message newer than the moment it was hidden.
  const isHidden = (key: string, thread: Thread) => {
    const hiddenAt = prefs[prefKey(key, thread)]?.hiddenAt;
    return !!hiddenAt && lastAt(thread) <= hiddenAt;
  };
  const zaloUnread = useMemo(() => {
    // Only accounts whose conversation list is known are checked against it (hidden/vanished ids must not count).
    const listed = new Map<string, Set<string>>();
    const addOwner = (owner: string | undefined) => owner && !listed.has(owner) && listed.set(owner, new Set());
    addOwner(selectedAccount ?? undefined);
    for (const [, thread] of threads) addOwner(thread.accountId);
    // A group counts only when its newest incoming message tags the account ("@name").
    const mentioned = new Set<string>();
    for (const [key, thread] of threads) {
      if (isHidden(key, thread)) continue;
      const owner = thread.accountId ?? selectedAccount ?? '';
      const id = prefKey(key, thread);
      listed.get(owner)?.add(id);
      if (
        thread.group &&
        thread.last &&
        !thread.last.self &&
        mentionsAccount(thread.last.text, accountNames.get(owner) ?? otherAccounts[owner]?.name)
      )
        mentioned.add(id);
    }
    return { counts: countZaloUnread(prefs, listed, mentioned), mentioned };
  }, [prefs, threads, selectedAccount, accountNames, otherAccounts]);
  const zaloTotal = accounts.reduce((count, item) => count + (zaloUnread.counts.get(item.id) ?? 0), 0);
  const totalUnread =
    zaloTotal +
    externalUnread('messenger') +
    externalUnread('mail') +
    externalUnread('linkedin') +
    externalUnread('discord');
  // Huy hiệu trên biểu tượng app (Dock/thanh tác vụ) theo cách của Discord: có người nhắc (@) thì hiện số lần nhắc, chỉ có tin chưa đọc thì hiện chấm.
  const mentionTotal =
    EXTERNAL_CHANNELS.reduce(
      (count, channelId) => count + controllers[channelId].threads.filter((thread) => thread.mentioned).length,
      0,
    ) + [...zaloUnread.mentioned].filter((id) => prefs[id]?.unread).length;
  useEffect(() => {
    if (!isTauri()) return;
    const label = mentionTotal > 0 ? String(Math.min(mentionTotal, 99)) : totalUnread > 0 ? '•' : undefined;
    void getCurrentWindow()
      .setBadgeLabel(label)
      .catch(() => undefined);
  }, [mentionTotal, totalUnread]);
  const listedThreads = threads.filter(
    ([key, thread]) =>
      (!unread || prefs[prefKey(key, thread)]?.unread) &&
      (!groupOnly || thread.group) &&
      (tab === 'strangers') === isStranger(thread) &&
      !isHidden(key, thread) &&
      matchesLabel(prefKey(key, thread)),
  );
  const orderedThreads = pinnedFirst(listedThreads, ([key, thread]) => !!prefs[prefKey(key, thread)]?.pinned);
  const unreadIds = orderedThreads.map(([key, thread]) => prefKey(key, thread)).filter((id) => prefs[id]?.unread);
  if (channel === 'all') {
    for (const { thread } of crossThreads) {
      const id = threadPrefId(thread);
      if (isUnreadThread(thread, prefs[id])) unreadIds.push(id);
    }
  }
  const accountsById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  // Small avatar of the owning account on a row, only shown when several accounts are listed together.
  function accountBadgeOf(item: Thread): AccountBadge {
    const ownerId = item.accountId ?? selectedAccount ?? '';
    const rowAccount = accountsById.get(ownerId);
    return {
      title: rowAccount?.name || 'Tài khoản Zalo',
      name: rowAccount?.name || 'Z',
      avatarKey: accountAvatars[ownerId] || item.accountId || selectedAccount || 'account',
      image: accountAvatars[ownerId] || (!item.accountId && connected ? (accountAvatar ?? undefined) : undefined),
    };
  }
  function handleRowClick(key: string, item: Thread, id: string) {
    setSelected(key);
    onDismissConnect?.();
    if (prefs[id]?.unread) markListRead([id]);
    if (item.accountId) return;
    onSelectThread(item);
    if (item.group && connected && verifiedGroupIds.has(item.threadId)) void onLoadHistory(item.threadId);
  }
  // Zalo: chờ tài khoản được chuyển và hội thoại có trong danh sách (tối đa 10 giây), rồi mở như bấm hàng.
  useEffect(() => {
    if (!pendingZalo) return;
    const timer = window.setTimeout(() => setPendingZalo(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [pendingZalo]);
  useEffect(() => {
    if (!pendingZalo || selectedAccount !== pendingZalo.accountId || channel !== 'zalo' || viewAll) return;
    const item = byKey.get(pendingZalo.key);
    if (!item) return;
    setPendingZalo(null);
    setTab(isStranger(item) ? 'strangers' : 'messages');
    handleRowClick(pendingZalo.key, item, prefKey(pendingZalo.key, item));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingZalo, selectedAccount, channel, viewAll, byKey]);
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

  const messengerRequests = messenger.threads.filter(
    (thread) =>
      thread.stranger &&
      (channel === 'all' || !externalAccount.messenger || externalAccount.messenger === thread.accountId) &&
      !isHiddenThread(prefs[threadPrefId(thread)], thread.timestamp) &&
      matchesLabel(threadPrefId(thread)),
  ).length;
  const zaloRequests = threads.filter(
    ([key, thread]) => isStranger(thread) && !isHidden(key, thread) && matchesLabel(prefKey(key, thread)),
  ).length;
  function resetFilters() {
    setSelectedLabels([]);
    setUnread(false);
    setGroupOnly(false);
    setMentionOnly(false);
    changeFolder('messages');
  }
  const pickedAccount = external ? externalAccount[channel] : showAll ? null : selectedAccount;
  const pinScope = JSON.stringify([
    channel,
    pickedAccount || null,
    external && pickedAccount ? (owners[external.channel].get(pickedAccount)?.backgroundId ?? null) : null,
  ]);
  const filters: ListFilters = {
    pinScope,
    togglePin: (id) => {
      toggleLabelPin(id, pinScope);
      if (channel === 'mail') setSelectedLabels((prev) => prev.filter((item) => item !== id));
    },
    unread,
    setUnread,
    group: groupOnly,
    setGroup: channel === 'mail' || channel === 'zalo' || channel === 'messenger' ? undefined : setGroupOnly,
    mention: mentionOnly,
    setMention: channel === 'discord' ? setMentionOnly : undefined,
    labels: activeLabels,
    toggle: (id) => {
      stopSelecting();
      setSelectedLabels((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    },
    reset: resetFilters,
    manage: () => setLabelManager(true),
    markRead: markListRead,
  };
  function changeFolder(next: MessageFolder) {
    if (next === tab) return;
    setTab(next);
    setSelected('');
    setFocus(null);
    stopSelecting();
  }
  const [privateChat, setPrivateChat] = useState<{ owner: string; thread: Thread }>();
  const current =
    byKey.get(selected) ??
    (privateChat && privateChat.owner === selectedAccount && selected === 'user:' + privateChat.thread.threadId
      ? privateChat.thread
      : undefined);
  const ownerId = current?.accountId || selectedAccount;
  // List keys may include a background account prefix; permissions use the provider thread identity.
  const aiThread = zaloPermissionThread(current);
  // One place per conversation: while it is open here, its mini window / bubble is closed and stays closed.
  const externalKey =
    external && externalCurrent
      ? `${external.channel}:${externalCurrent.thread.accountId}:${externalCurrent.thread.id}`
      : null;
  const mainChatKey = external
    ? externalKey
    : current && !current.accountId && selectedAccount
      ? `zalo:${selectedAccount}:${current.group ? 'group' : 'user'}:${current.threadId}`
      : null;
  useEffect(() => {
    setMainOpenChat(mainChatKey);
    return () => setMainOpenChat(null);
  }, [mainChatKey]);
  useActiveThread(!external && current && ownerId ? prefKey(selected, current) : undefined);
  const backgroundId = ownerId ? 'zalo:' + ownerId : undefined;
  const labelOwner = external ? pickedAccount || externalCurrent?.thread.accountId : ownerId;
  const labelAccount =
    external && labelOwner
      ? chatAccount(external.channel, labelOwner, owners[external.channel].get(labelOwner)?.backgroundId)
      : external
        ? undefined
        : backgroundId;
  const conversation = useMemo(() => conversations.get(selected) ?? [], [conversations, selected]);
  // Hội thoại của tài khoản khác: hiện tin ngay nếu đã có; chưa có thì skeleton cho tới khi nạp riêng xong, không để vùng trắng.
  const otherOwner = current?.accountId;
  const otherStateKey = otherOwner && current ? `${otherOwner}|${current.group ? 'g' : 'u'}:${current.threadId}` : '';
  useEffect(() => {
    if (otherStateKey && otherOwner && current)
      onOpenOtherThread(otherOwner, `${current.group ? 'g' : 'u'}:${current.threadId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherStateKey, conversation.length === 0]);
  const areaState = messageAreaState({
    hasConversation: Boolean(current),
    messageCount: conversation.length,
    cacheStatus: otherOwner
      ? otherThreadView({ threadMessages: conversation.length, threadState: otherThreads[otherStateKey] }) === 'loading'
        ? 'loading'
        : 'ready'
      : cacheStatus,
    historyState: current?.group ? history[current.threadId] : undefined,
    restoring: loading,
  });
  // Opening a conversation is a user action: background prefetch yields to it.
  const openedAt = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!selected) return;
    touchUserActivity();
    openedAt.current = { key: selected, at: performance.now() };
  }, [selected]);
  useEffect(() => {
    const opened = openedAt.current;
    if (!opened || opened.key !== selected || !conversation.length) return;
    openedAt.current = null;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('lumina.debug.perf'))
      console.debug(
        '[perf] zalo first messages',
        selected,
        Math.round(performance.now() - opened.at) + 'ms',
        conversation.length,
      );
  }, [selected, conversation.length]);
  useThreadAgentContext({
    channel: 'zalo',
    accountId: ownerId,
    threadId: current ? selected : undefined,
    name: current?.name,
    messages: conversation,
    disabled: !!external,
    onUseReply: (text) => {
      setDrafts((previous) => ({ ...previous, [selected]: text }));
      requestAnimationFrame(() => inputRef.current?.focus());
    },
  });
  const commonGroups = useMemo(() => {
    const members = new Map<string, Map<string, string>>();
    for (const chatMessage of visibleMessages) {
      if (!chatMessage.group || chatMessage.self || !chatMessage.senderId || chatMessage.accountId) continue;
      const shared = members.get(chatMessage.senderId) ?? new Map<string, string>();
      shared.set(chatMessage.threadId, groupNames.get(chatMessage.threadId) || threadName(chatMessage));
      members.set(chatMessage.senderId, shared);
    }
    return members;
  }, [visibleMessages, groupNames]);
  function memberProfile(chatMessage: ZaloChatMessage): Profile {
    const id = chatMessage.senderId;
    const local = !current?.accountId && !chatMessage.accountId;
    const valid = local && id && /^[1-9]\d{0,127}$/.test(id) && id !== selectedAccount;
    const person = valid ? threadProfiles['user:' + id] : undefined;
    const name = person?.name || chatMessage.sender || 'Thành viên';
    return {
      network: 'Zalo',
      name,
      gender: person?.gender,
      image: person?.image,
      memberOf: current?.name,
      friends: valid ? friendSet?.has(id) : undefined,
      groups: valid ? Array.from(commonGroups.get(id)?.values() ?? []) : undefined,
      onCall: valid
        ? () => {
            void openZaloForCall(name).then(setCallNote);
          }
        : undefined,
      onChat:
        valid && connected && selectedAccount
          ? () => {
              const thread = { threadId: id, group: false, name, avatar: person?.image };
              setPrivateChat({ owner: selectedAccount, thread });
              setSelected('user:' + id);
              onSelectThread(thread);
            }
          : undefined,
    };
  }
  const members = useMemo(() => {
    const list = new Map<string, Profile>();
    if (current?.group) {
      for (const chatMessage of conversation) {
        if (!chatMessage.self && chatMessage.senderId) list.set(chatMessage.senderId, memberProfile(chatMessage));
        if (!current.accountId && !chatMessage.accountId) for (const mention of chatMessage.mentions ?? []) {
          const person = threadProfiles['user:' + mention.uid];
          if (person?.name && !list.has(mention.uid)) list.set(mention.uid, { network: 'Zalo', name: person.name, image: person.image, gender: person.gender, memberOf: current.name });
        }
      }
    }
    return list;
  }, [conversation, current, selectedAccount, connected, threadProfiles, commonGroups, friendSet, onSelectThread]);
  const verifiedDirectIds = useMemo(() => new Set(verifiedDirect), [verifiedDirect]);
  const verifiedGroupIds = useMemo(() => new Set(verifiedGroups), [verifiedGroups]);
  const direct = current && !current.group && !current.accountId ? current.threadId : undefined;
  const profile: Profile | undefined = current
    ? {
        network: 'Zalo',
        gender: direct ? threadProfiles['user:' + direct]?.gender : undefined,
        scope: chatScope(backgroundId, aiThread),
        name: current.name,
        image: current.avatar,
        group: current.group,
        members,
        onChat: direct
          ? () => {
              if (!connected) {
                onOpenSettings();
                return;
              }
              if (!verifiedDirectIds.has(direct)) {
                onVerifyDirect(direct);
                return;
              }
              requestAnimationFrame(() => inputRef.current?.focus());
            }
          : undefined,
        onCall: direct ? startZaloCall : undefined,
        friends: direct ? friendSet?.has(direct) : undefined,
        groups: direct ? Array.from(commonGroups.get(direct)?.values() ?? []) : undefined,
      }
    : undefined;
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
  const verified =
    !!current &&
    !current.accountId &&
    (current.group ? verifiedGroupIds.has(current.threadId) : verifiedDirectIds.has(current.threadId));
  const foreign = !!current?.accountId;
  const threadReadOnly = useThreadReadOnly(chatScope(backgroundId, aiThread));
  const readOnly = threadReadOnly;
  const groupLocked = !!current?.group && !!threadProfiles[`group:${current.threadId}`]?.sendRestricted;
  const canCompose = !!current && !foreign && connected && verified && !sending && !groupLocked;
  const links = useMemo(() => {
    const found = new Set<string>();
    for (const message of conversation) {
      if (message.kind) continue;
      for (const link of messageUrls(legacyLinkText(message.text))) found.add(link.href);
    }
    return Array.from(found);
  }, [conversation]);
  const attachmentFor = (message: ZaloChatMessage) =>
    scopedZaloAttachment(attachments, ownerId, selectedAccount, `${keyOf(message)}:${message.id}`);
  const sharedImages = useMemo(
    () =>
      conversation
        .filter(
          (message) =>
            message.text !== '[Nhãn dán]' &&
            message.text !== '[Nhãn dán Zalo chưa được hỗ trợ]' &&
            (message.kind === 'image' || attachmentFor(message)?.kind === 'image'),
        )
        .map((message) => ({ ...message, attachment: attachmentFor(message) })),
    [conversation, attachments, ownerId, selectedAccount],
  );
  const sharedFiles = useMemo(
    () =>
      conversation
        .filter((message) => message.kind === 'file' || attachmentFor(message)?.kind === 'file')
        .map((message) => ({ ...message, attachment: attachmentFor(message) })),
    [conversation, attachments, ownerId, selectedAccount],
  );
  function insertText(text: string) {
    if (!current) return;
    const input = inputRef.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? start;
    setDrafts((previous) => ({ ...previous, [selected]: draft.slice(0, start) + text + draft.slice(end) }));
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  const [callNote, setCallNote] = useState('');
  function startZaloCall() {
    if (current) void openZaloForCall(current.name).then(setCallNote);
  }
  async function sendFiles(files: File[]) {
    if (!current || preparing || !canCompose) return;
    const { sendable, skipped } = planFiles(files);
    setPreparing(true);
    setFileError('');
    const problems: string[] = [];
    try {
      for (const file of sendable) {
        try {
          const { width, height } = await inspectFile(file);
          if (!(await onSendFile(current, file, width, height)))
            problems.push('Không thể xác nhận gửi. Kiểm tra Zalo trước khi thử lại.');
        } catch (error) {
          problems.push(error instanceof Error ? error.message : 'Không thể đọc tệp hoặc ảnh đã chọn.');
        }
      }
    } finally {
      setPreparing(false);
    }
    const note = [...problems.slice(0, 2), skippedNote(skipped)].filter(Boolean).join(' ');
    if (note) setFileError(note);
  }
  const drop = useFileDrop((files) => void sendFiles(files), canCompose && !preparing);
  async function submit() {
    if (!current || !canCompose || !draft.trim() || overLimit) return;
    const text = draft;
    if (await onSend(current, quoted, quote.reply?.nativeId, quote.nativeQuote)) {
      quote.cancel();
      setDrafts((previous) => (previous[selected] === text ? { ...previous, [selected]: '' } : previous));
    }
  }
  const accountCount = {
    messenger: messenger.accounts.length,
    zalo: accounts.length,
    mail: mail.accounts.length,
    linkedin: linkedin.accounts.length,
    discord: discord.accounts.length,
    telegram: telegram.accounts.length,
  };
  const allChannels = ['discord', 'messenger', 'zalo', 'mail', 'linkedin', 'telegram'] as const;
  const channelOrder = useChannelOrder(allChannels);
  const channelsWithAccounts = channelOrder.order.filter((id): id is (typeof allChannels)[number] => {
    if (!allChannels.some((known) => known === id)) return false;
    return (
      id === 'zalo' || id === 'messenger' || id === 'discord' || id === 'telegram' ||
      accountCount[id as keyof typeof accountCount] > 0 || channel === id
    );
  });
  const panelHidden = !(customerOpen && external?.channel !== 'mail');
  const shellCols = navCollapsed
    ? panelHidden
      ? 'grid-cols-[0px_340px_minmax(260px,1fr)_0px]'
      : 'grid-cols-[0px_340px_minmax(260px,1fr)_330px]'
    : panelHidden
      ? SHELL_COLS_NO_PANEL
      : SHELL_COLS;
  return (
    <section data-customer-hidden={panelHidden || undefined} className={SHELL + ' ' + shellCols} aria-label="Hộp thư">
      <aside
        className={navCollapsed ? 'invisible min-w-0 overflow-hidden border-0 p-0 max-[920px]:col-span-full' : NAV + (channel === 'discord' ? ' min-h-0 max-[920px]:max-h-[40dvh] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--blue)' : '')}
        tabIndex={!navCollapsed && channel === 'discord' ? 0 : undefined}
        aria-label="Điều hướng hộp thư"
        inert={navCollapsed}
      >
        <div className="relative flex items-center gap-2 border-b border-[#eaecf0] px-2.5 pt-2 pb-2.5 mb-0.5 text-base text-[#101828] dark:text-(--ink)">
          <Icon
            className="box-content size-[18px] rounded-lg bg-[#eaf2ff] p-[5px] text-[#175cd3]"
            name="mail"
            size={20}
          />
          <strong className="text-[15px] font-bold tracking-[-.01em]">Hộp thư</strong>
          <button
            type="button"
            className="ml-auto grid size-[26px] flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 text-[#98a2b3]! hover:bg-[#f2f4f7] hover:text-[#344054]! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb]"
            aria-label="Thu gọn thanh bên"
            title="Thu gọn thanh bên"
            onClick={toggleNav}
          >
            <Icon className="rotate-90" name="chevron" size={16} />
          </button>
        </div>
        <nav className="max-[920px]:flex max-[920px]:flex-wrap" aria-label="Kênh liên lạc">
          <button
            type="button"
            className={NAV_ITEM + ' ' + (channel === 'all' ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}
            aria-pressed={channel === 'all'}
            onClick={() => {
              setChannel('all');
              resetFilters();
              stopSelecting();
              setSelected('');
            }}
          >
            <Icon name="mail" size={19} />
            Tất cả tin nhắn
          </button>
          <span className="sr-only" role="status" aria-live="polite">
            {channelOrder.announcement}
          </span>
          {channelsWithAccounts.map((id, position) => (
            <ChannelOrderItem
              key={id}
              id={id}
              name={CHANNEL_NAMES[id]}
              previous={channelsWithAccounts[position - 1]}
              next={channelsWithAccounts[position + 1]}
              dragging={channelOrder.dragging}
              move={(source, target, after) => channelOrder.move(source, target, after, CHANNEL_NAMES[source as Channel] || source)}
              trigger={
              <button
                type="button"
                className={NAV_ITEM + ' min-w-0 flex-1 ' + (channel === id ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}
                aria-pressed={channel === id}
                onClick={() => {
                  setChannel(id);
                  resetFilters();
                  setFocus(null);
                  stopSelecting();
                  setSelected('');
                }}
              >
                <img className="size-5 flex-none object-contain" src={LOGOS[id]} alt="" />
                {CHANNEL_NAMES[id]}
                <NavBadge count={id === 'zalo' ? zaloTotal : externalUnread(id)} live />
              </button>
              }
            >
              {channel === id && (
                <div
                  className="mt-0.5 mb-1.5 ml-[18px] grid gap-0.5 border-l border-[#e4e7ec] pl-2.5"
                  role="group"
                  aria-label={`Tài khoản ${CHANNEL_NAMES[channel]}`}
                >
                  {external ? (
                    <AccountPicker
                      total={externalUnread(external.channel)}
                      accounts={external.accounts.map((account) => ({
                        ...account,
                        name: account.name || account.id,
                        unread:
                          channel === 'mail'
                            ? (account.unread ?? 0)
                            : (chatUnread.get(channel + ':' + account.id) ?? 0),
                      }))}
                      selected={externalSpace[channel] ? null : (externalAccount[channel] ?? null)}
                      spaces={external.spaces}
                      space={externalSpace[channel] ?? null}
                      onSpace={(entry) => {
                        setExternalSpace((prev) => ({ ...prev, [channel]: entry.id }));
                        setExternalAccount((prev) => ({ ...prev, [channel]: entry.accountId }));
                        setSelectedLabels([]);
                      }}
                      onSelect={(id) => {
                        setConnectFor(null);
                        setExternalSpace((prev) => ({ ...prev, [channel]: null }));
                        setExternalAccount((prev) => ({ ...prev, [channel]: id }));
                        setSelectedLabels([]);
                        if (channel === 'mail') external.markSeen?.(id);
                      }}
                      onAdd={() => setConnectFor(external.channel)}
                    />
                  ) : (
                    <AccountPicker
                      total={zaloTotal}
                      accounts={accounts.map((item) => ({
                        id: item.id,
                        name: item.name || `Tài khoản …${item.id.slice(-4)}`,
                        connected: !!item.connected,
                        avatar:
                          accountAvatars[item.id] ||
                          (item.connected && item.id === selectedAccount ? (accountAvatar ?? undefined) : undefined),
                        unread: zaloUnread.counts.get(item.id) ?? 0,
                      }))}
                      selected={viewAll ? null : (selectedAccount ?? null)}
                      onSelect={(id) => {
                        stopSelecting();
                        setSelectedLabels([]);
                        setViewAll(id === null);
                        setSelected('');
                        if (id) onSwitchAccount(id);
                      }}
                      onAdd={onAddAccount}
                    />
                  )}
                  {channel === 'mail' && <MailFolders />}
                  {(channel === 'messenger' || channel === 'zalo') && accountCount[channel] > 0 && (
                    <MessageFolders
                      folder={tab}
                      groupOnly={groupOnly}
                      count={channel === 'messenger' ? messengerRequests : zaloRequests}
                      onChange={(next, groups) => {
                        setGroupOnly(groups);
                        setSelected('');
                        changeFolder(next);
                      }}
                    />
                  )}
                  <LabelShortcuts filters={filters} />
                </div>
              )}
            </ChannelOrderItem>
          ))}
        </nav>
        {channel === 'all' && <LabelShortcuts filters={filters} />}
      </aside>
      {external ? (
        <ChannelInbox
          filters={external.channel === 'mail' ? undefined : filters}
          controller={external}
          folder={external.strangerTab ? tab : 'messages'}
          accountId={externalAccount[external.channel] ?? null}
          spaceId={externalSpace[external.channel] ?? null}
          connecting={false}
          onAddAccount={() => setConnectFor(external.channel)}
          onDismissConnect={() => setConnectFor(null)}
          connectPanel={
            connectFor === external.channel && (connectFor === 'messenger' || connectFor === 'discord') ? (
              <PersonalLoginCard service={connectFor} onClose={() => setConnectFor(null)} />
            ) : undefined
          }
          focus={focus && focus.channel === external.channel ? focus : null}
          matchesLabel={matchesLabel}
          searchSlot={searchBox}
          prefs={prefs}
          onPref={updatePref}
          onManageLabels={() => setLabelManager(true)}
          panel={
            external.channel === 'mail'
              ? undefined
              : {
                  open: customerOpen,
                  onToggle: () => setCustomerOpen((value) => !value),
                  onHeight: setChatHeaderHeight,
                  onCurrent: setExternalCurrent,
                }
          }
        />
      ) : (
        <>
          <aside
            className="relative flex min-w-0 flex-col border-r border-[#e4e7ec] bg-white dark:border-(--line) dark:bg-(--surface)"
            aria-label="Danh sách hội thoại"
          >
            {searchBox}
            {!connected && !loading && (
              <div className="border-b border-[#e6eaf1] px-[15px] pt-2.5 pb-3">
                <p className="m-0 text-xs leading-normal text-[#475467]">
                  {cacheStatus === 'ready'
                    ? 'Đây là dữ liệu đã lưu. Cần kết nối lại để tiếp tục đồng bộ.'
                    : 'Kết nối Zalo để đồng bộ dữ liệu.'}
                </p>
              </div>
            )}
            {!selecting && (
              <ThreadFilters
                filters={filters}
                unreadIds={unreadIds}
                select={() => setSelecting(true)}
                empty={!orderedThreads.length && !(channel === 'all' && crossThreads.length)}
              />
            )}
            {tab === 'strangers' && !friends && (
              <p className={NOTE}>
                {connected ? 'Đang tải danh sách bạn bè…' : 'Kết nối Zalo để phân biệt tin nhắn người lạ.'}
              </p>
            )}
            {selecting && (
              <BulkBar
                activeId={current ? prefKey(selected, current) : undefined}
                onCloseActive={() => setSelected('')}
                profiles={[
                  ...(channel === 'all'
                    ? crossThreads.map(({ thread }) => ({ ...thread, id: threadPrefId(thread) }))
                    : []),
                  ...orderedThreads.map(([key, item]) => ({ ...item, id: prefKey(key, item) })),
                ]}
                checked={checked}
                onChange={setChecked}
                onDone={stopSelecting}
              />
            )}
            <nav ref={zaloList} aria-label="Hội thoại Zalo" className="min-h-0 overflow-y-auto dark:bg-(--base)">
              {showAll && accounts.some((item) => item.id !== selectedAccount && !otherAccounts[item.id]) && (
                <p className={NOTE}>Bấm vào một tài khoản để xem hội thoại của tài khoản đó.</p>
              )}
              {unread && !unreadIds.length && <p className={NOTE}>Không có hội thoại chưa đọc.</p>}
              {!unread && channel === 'zalo' && tab === 'strangers' && friends && !orderedThreads.length && (
                <p className={NOTE}>Chưa có tin nhắn người lạ.</p>
              )}
              {channel === 'all' &&
                crossThreads.map(({ channel: from, thread }) => {
                  const owner = owners[from].get(thread.accountId);
                  return (
                    <div
                      key={`${from}:${thread.accountId}:${thread.id}`}
                      className={ROW + (selecting ? ' cursor-pointer [&>button]:pl-10' : '')}
                      onClickCapture={
                        selecting
                          ? (event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              toggleChecked(threadPrefId(thread));
                            }
                          : undefined
                      }
                    >
                      {selecting && (
                        <input
                          type="checkbox"
                          className={CHECK}
                          checked={checked.has(threadPrefId(thread))}
                          onChange={() => {}}
                          aria-label={`Chọn ${thread.name}`}
                        />
                      )}
                      <ChannelThreadItem
                        thread={thread}
                        pinned={prefs[threadPrefId(thread)]?.pinned}
                        scope={chatScope(chatAccount(from, thread.accountId, owner?.backgroundId), thread.id)}
                        owner={{ name: owner?.name || CHANNEL_NAMES[from], avatar: owner?.avatar }}
                        channelLabel={CHANNEL_NAMES[from]}
                        unread={isUnreadThread(thread, prefs[threadPrefId(thread)])}
                        onMarkRead={() => {
                          updatePref(threadPrefId(thread), { unread: false, readAt: Date.now() });
                          controllers[from].markSeen?.(thread.accountId, thread.id);
                        }}
                        onClick={() => {
                          setExternalAccount((previous) => ({ ...previous, [from]: null }));
                          setFocus({
                            channel: from,
                            accountId: thread.accountId,
                            threadId: thread.id,
                            nonce: Date.now(),
                          });
                          setChannel(from);
                          setSelected('');
                        }}
                      />
                    </div>
                  );
                })}
              {orderedThreads.map(([key, item]) => {
                const id = prefKey(key, item);
                return (
                  <ZaloThreadRow
                    key={key}
                    item={item}
                    id={id}
                    pref={prefs[id]}
                    labels={labelsOf(labelState, id)}
                    active={selected === key}
                    selecting={selecting}
                    checked={checked.has(id)}
                    accountBadge={showAll ? accountBadgeOf(item) : null}
                    nameScope={chatScope('zalo:' + (item.accountId ?? selectedAccount), key)}
                    menu={menu}
                    onOpen={() => handleRowClick(key, item, id)}
                    onToggleChecked={() => toggleChecked(id)}
                    onDeselect={() => setSelected('')}
                    onManageLabels={() => setLabelManager(true)}
                    historyState={item.group && !item.accountId ? history[item.threadId] : undefined}
                  />
                );
              })}
            </nav>
          </aside>
          {shouldShowConnectPanel({ hasConversation: Boolean(current), hasPanel: Boolean(connectPanel) }) ? (
            <div data-inbox-main className={CHAT_MAIN}>
              <div className={connectPanelLayout}>{connectPanel}</div>
            </div>
          ) : (
            <div data-inbox-main className={CHAT_MAIN} {...drop.props}>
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
              <ConversationChatHeader
                prefs={prefs}
                onPref={updatePref}
                backgroundId={backgroundId}
                aiAccounts={accounts.map((item) => ({
                  id: 'zalo:' + item.id,
                  name: item.name || `Tài khoản …${item.id.slice(-4)}`,
                }))}
                labelKey={current ? prefKey(selected, current) : undefined}
                manageLabels={() => setLabelManager(true)}
                replySettings={
                  current && backgroundId && aiThread
                    ? {
                        thread: aiThread,
                        messages: conversation,
                        blocked: !canCompose || readOnly || preparing || !!draft || !!quote.reply,
                        draft: (text) => setDrafts((prev) => (prev[selected] ? prev : { ...prev, [selected]: text })),
                        typing: () =>
                          readOnly
                            ? Promise.resolve()
                            : zaloInvoke('zalo_typing', {
                                account: ownerId,
                                threadId: current.threadId,
                                group: current.group,
                                automated: true,
                              }),
                        send: (text) => onSend(current, text, undefined, undefined, true, ownerId ?? undefined),
                      }
                    : undefined
                }
                headerRef={chatHeader}
                thread={current}
                profile={profile}
                subtitle={connected ? 'Zalo · Đã kết nối' : `Zalo · ${status}`}
                onPopout={
                  current && !current.accountId && selectedAccount
                    ? () => {
                        setMainOpenChat(null);
                        openPopupChat({
                          key: `zalo:${selectedAccount}:${keyOf({ threadId: current.threadId, group: current.group } as ZaloChatMessage)}`,
                          accountId: selectedAccount,
                          channel: 'zalo',
                          name: current.name,
                          avatar: current.avatar,
                          threadId: current.threadId,
                          group: current.group,
                        });
                        setSelected('');
                      }
                    : undefined
                }
                open={customerOpen}
                onToggle={() => setCustomerOpen((value) => !value)}
                onCall={current && !current.group && !current.accountId ? startZaloCall : undefined}
              />
              {callNote && (
                <div className={STATUS} role="status">
                  {callNote}{' '}
                  <button className={STATUS_BUTTON} type="button" onClick={() => setCallNote('')}>
                    Đóng
                  </button>
                </div>
              )}
              {bannerText && (
                <div
                  className="flex min-h-14 items-center justify-between gap-3 bg-[#fef3f2] px-4 py-2.5 text-sm leading-normal text-[#b42318] dark:bg-[#3b1d1a] dark:text-[#fda29b]"
                  role="alert"
                >
                  <span className="min-w-0 flex-1">{bannerText}</span>
                  {!connected && (
                    <button
                      type="button"
                      className="min-h-9 shrink-0 cursor-pointer rounded-lg border border-[#b2ccff] bg-[#eff6ff] px-3.5 text-sm! font-semibold! text-[#175cd3]! disabled:cursor-default disabled:opacity-60 dark:border-[#2a5f9e] dark:bg-[#194473] dark:text-[#9dbcf5]! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0068ff]"
                      disabled={loading}
                      onClick={onOpenSettings}
                    >
                      {loading ? 'Đang kết nối…' : 'Kết nối lại'}
                    </button>
                  )}
                </div>
              )}
              {notice && (
                <div className={STATUS} role="status">
                  {notice}
                </div>
              )}
              {current?.group && (
                <div className={STATUS} role="status">
                  {!connected ? (
                    'Đã ngắt kết nối; lịch sử có thể chưa đầy đủ.'
                  ) : !verified ? (
                    'Nhóm lưu cục bộ chưa được xác minh trong phiên này.'
                  ) : history[current.threadId] === 'loading' ? (
                    'Đang tải tin nhắn nhóm…'
                  ) : history[current.threadId] === 'error' ? (
                    <>
                      Không tải được lịch sử nhóm.{' '}
                      <button
                        className={STATUS_BUTTON}
                        type="button"
                        onClick={() => void onLoadHistory(current.threadId)}
                        disabled={!connected}
                      >
                        Thử lại
                      </button>
                    </>
                  ) : history[current.threadId] === 'partial' ? (
                    'Chỉ tải tin văn bản từ trang gần nhất (tối đa 50 tin), có thể chưa đầy đủ.'
                  ) : (
                    <>
                      Chưa tải lịch sử nhóm.{' '}
                      <button
                        className={STATUS_BUTTON}
                        type="button"
                        onClick={() => void onLoadHistory(current.threadId)}
                      >
                        Tải tin
                      </button>
                    </>
                  )}
                </div>
              )}
              {current && !current.group && connected && !verified && (
                <div className={STATUS}>
                  {directVerification[current.threadId] === 'loading' ? (
                    'Đang xác minh liên hệ với Zalo…'
                  ) : (
                    <>
                      {directVerificationMessage(directVerification[current.threadId])}{' '}
                      <button
                        className={STATUS_BUTTON}
                        type="button"
                        onClick={() => void onVerifyDirect(current.threadId)}
                      >
                        Thử lại
                      </button>
                    </>
                  )}
                </div>
              )}
              {foreign && current?.accountId && (
                <div className={STATUS} role="status">
                  Tin nhắn đã lưu của tài khoản {nameOfAccount(current.accountId)}.{' '}
                  <button
                    className={STATUS_BUTTON}
                    type="button"
                    onClick={() => {
                      setViewAll(false);
                      setChannel('zalo');
                      setSelected('');
                      onSwitchAccount(current.accountId!);
                    }}
                  >
                    Chuyển sang tài khoản này để trả lời
                  </button>
                </div>
              )}
              <ConversationChatArea
                backgroundId={backgroundId}
                backgroundThread={current ? selected : undefined}
                reactionScope={
                  current && selectedAccount && verified && connected
                    ? { channel: 'zalo', account: selectedAccount, threadId: current.threadId, group: current.group }
                    : undefined
                }
                messages={conversation}
                resetKey={selected}
                empty={
                  !supported ? (
                    <ConversationEmpty iconName="chat" title={`${CHANNEL_NAMES[channel]} chưa được hỗ trợ`}>
                      Kênh này chưa có kết nối. Hiện chỉ Zalo cá nhân dùng được.
                    </ConversationEmpty>
                  ) : !current ? (
                    <ConversationEmpty
                      {...(channel === 'zalo' ? { icon: LOGOS.zalo } : { iconName: 'chat' as const })}
                      title={
                        threads.length
                          ? 'Chọn một hội thoại'
                          : loading
                            ? 'Đang kết nối Zalo'
                            : connected
                              ? 'Chưa có tin nhắn mới'
                              : 'Chưa kết nối Zalo'
                      }
                      action={
                        !connected && !loading && !bannerText ? (
                          <button
                            type="button"
                            className="min-h-10 cursor-pointer rounded-lg border border-[#b2ccff] bg-[#eff6ff] px-3.5 text-sm! font-semibold! text-[#175cd3]! dark:border-[#2a5f9e] dark:bg-[#194473] dark:text-[#9dbcf5]! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0068ff]"
                            onClick={onOpenSettings}
                          >
                            {cacheStatus === 'ready' ? 'Kết nối lại' : 'Kết nối Zalo'}
                          </button>
                        ) : undefined
                      }
                    >
                      {threads.length
                        ? 'Chọn hội thoại bên trái để xem nội dung và trả lời.'
                        : loading
                          ? 'Hoàn tất kết nối để xem tin nhắn trong phiên này.'
                          : connected
                            ? 'Tin nhắn văn bản nhận được trong phiên sẽ xuất hiện tại đây.'
                            : 'Mở Cài đặt để kết nối tài khoản Zalo.'}
                    </ConversationEmpty>
                  ) : areaState === 'loading' ? (
                    <div className="flex size-full flex-1 flex-col gap-3 p-6" role="status" aria-live="polite">
                      <span className="text-sm text-[#667085] dark:text-[#98a2b3]">Đang tải tin nhắn…</span>
                      {[60, 40, 52, 34].map((width, index) => (
                        <div
                          key={index}
                          className={`h-9 animate-pulse rounded-2xl bg-[#e4e7ec] dark:bg-[#344054] ${index % 2 ? 'self-end' : 'self-start'}`}
                          style={{ width: `${width}%` }}
                        />
                      ))}
                    </div>
                  ) : conversation.length === 0 ? (
                    <ConversationEmpty title="Chưa có tin nhắn trong hội thoại này">
                      {connected && current.group && history[current.threadId] === 'loading'
                        ? 'Đang tải tin nhắn nhóm…'
                        : current.group
                          ? 'Dữ liệu hiển thị có thể chưa đầy đủ.'
                          : 'Nhập tin nhắn bên dưới để bắt đầu trò chuyện.'}
                    </ConversationEmpty>
                  ) : undefined
                }
                showSenderNames={!!current?.group}
                renderAvatar={(chatMessage) =>
                  profile && (
                    <ProfileAvatar
                      profile={
                        current?.group
                          ? (chatMessage.senderId && members.get(chatMessage.senderId)) || memberProfile(chatMessage)
                          : profile
                      }
                    />
                  )
                }
                isMedia={(chatMessage) =>
                  !chatMessage.recalled &&
                  attachmentFor(chatMessage)?.kind === 'image' &&
                  !!attachmentFor(chatMessage)?.preview
                }
                isCaptioned={(chatMessage) =>
                  !chatMessage.recalled && isCaptionedImage(chatMessage.text, attachmentFor(chatMessage))
                }
                renderBody={(chatMessage) => (
                  <ZaloMessageBody
                    account={ownerId}
                    profiles={current?.accountId ? undefined : members}
                    message={chatMessage}
                    attachment={attachmentFor(chatMessage)}
                    onDownload={() => onDownloadAttachment(chatMessage, chatMessage.id)}
                    onLoadText={ownerId && ownerId === selectedAccount && connected && !foreign ? () => onLoadTextAttachment(chatMessage, chatMessage.id, ownerId) : undefined}
                    onTextDownload={ownerId && ownerId === selectedAccount && connected && !foreign ? () => onDownloadAttachment(chatMessage, chatMessage.id, ownerId) : undefined}
                    onLoadVideo={() => onLoadVideo(chatMessage, chatMessage.id)}
                  />
                )}
                canReply={connected && !foreign}
                onReply={(chatMessage) => quote.start(chatMessage, attachmentFor(chatMessage))}
                downloadOf={(chatMessage) => {
                  const file = attachmentFor(chatMessage);
                  if (file?.kind === 'file' && /\.txt$/i.test(file.filename))
                    return file.available && ownerId && ownerId === selectedAccount && connected && !foreign
                      ? () => onDownloadAttachment(chatMessage, chatMessage.id, ownerId)
                      : null;
                  return file?.available
                    ? () => onDownloadAttachment(chatMessage, chatMessage.id)
                    : file?.kind === 'image' && file.preview
                      ? () => saveImage(file.preview!)
                      : null;
                }}
                copyOf={(chatMessage) =>
                  chatMessage.recalled ? null : messageCopy(chatMessage, attachmentFor(chatMessage))
                }
                ownActionsOf={(chatMessage) => {
                  // Only own, not yet recalled messages on a connected, verified chat; the worker still needs the original ids.
                  if (
                    !chatMessage.self ||
                    chatMessage.recalled ||
                    !chatMessage.quotable ||
                    chatMessage.accountId ||
                    !current ||
                    !selectedAccount ||
                    !connected ||
                    foreign ||
                    !verified ||
                    !/^\d{1,128}$/.test(chatMessage.id)
                  )
                    return null;
                  const target = {
                    account: selectedAccount,
                    threadId: current.threadId,
                    group: current.group,
                    messageId: chatMessage.id,
                  };
                  return {
                    recallNote: 'Người nhận cũng không còn thấy nội dung. Hành động này gửi tới Zalo.',
                    recall: () =>
                      void recallMessage(target).then((result) => {
                        if (result !== 'ok') showChatNotice(RECALL_ERRORS[result]);
                      }),
                  };
                }}
                statusOf={(chatMessage) => {
                  if (chatMessage !== lastSent) return null;
                  // Sent = Zalo returned a server id; delivered/seen only from Zalo receipt events.
                  return messageStatus({
                    id: chatMessage.id,
                    receipt: selectedAccount
                      ? readDelivery(selectedAccount, chatMessage.group, chatMessage.threadId, chatMessage.id)
                      : undefined,
                  });
                }}
                typeLabel={(chatMessage) =>
                  chatMessage.kind === 'image'
                    ? 'Ảnh'
                    : chatMessage.kind === 'file' || attachmentFor(chatMessage)
                      ? 'Tệp'
                      : 'Tin nhắn văn bản'
                }
              />
              <ConversationChatInput
                aiContext={makeVeyraThreadContext({ channel: 'zalo', accountId: ownerId, threadId: current ? selected : undefined, name: current?.name, messages: conversation })}
                media={() => conversation.map((chatMessage) => attachmentFor(chatMessage)?.preview)}
                accountKey={backgroundId}
                threadKey={selected}
                {...(current
                  ? {
                      groupMembers: [
                        ...(selectedAccount
                          ? [
                              {
                                id: selectedAccount,
                                name: nameOfAccount(selectedAccount),
                                ...(accountAvatars[selectedAccount] ? { avatar: accountAvatars[selectedAccount] } : {}),
                              },
                            ]
                          : []),
                        ...(current.group
                          ? [...members.entries()].map(([id, member]) => ({
                              id,
                              name: member.name,
                              ...(member.image ? { avatar: member.image } : {}),
                            }))
                          : [
                              {
                                id: current.threadId,
                                name: current.name,
                                ...(current.avatar ? { avatar: current.avatar } : {}),
                              },
                            ]
                        ).filter((member) => member.name && member.id !== selectedAccount),
                      ],
                    }
                  : {})}
                draft={draft}
                onDraftChange={(value) => setDrafts((previous) => ({ ...previous, [selected]: value }))}
                onSubmit={() => void submit()}
                inputRef={inputRef}
                inputId="zalo-message-input"
                hintId="zalo-message-limit"
                placeholder={
                  !current
                    ? 'Chọn hội thoại để nhập tin nhắn'
                    : groupLocked
                        ? 'Chỉ quản trị viên được nhắn trong nhóm này'
                        : foreign
                          ? 'Chuyển sang tài khoản này để gửi tin nhắn'
                          : !connected
                            ? 'Kết nối lại để gửi tin nhắn'
                            : !verified
                              ? 'Hội thoại chưa được xác minh trong phiên'
                              : 'Nhập tin nhắn…'
                }
                hint={
                  groupLocked
                      ? 'Quản trị viên nhóm đã tắt quyền nhắn tin của thành viên.'
                      : foreign
                        ? null
                        : overLimit
                          ? `Tin nhắn vượt giới hạn 10.000 byte (${draftBytes} byte).`
                          : current && connected && !verified
                            ? 'Hội thoại chưa được xác minh'
                            : draftBytes > 8000
                              ? `${draftBytes}/10.000 byte`
                              : null
                }
                disabled={!canCompose}
                canSend={canCompose && !!draft.trim() && !overLimit}
                sending={sending}
                overLimit={overLimit}
                maxLength={10000}
                reply={quote.reply}
                onCancelReply={quote.cancel}
                onPasteFiles={canCompose && !preparing ? (files) => void sendFiles(files) : undefined}
                toolbar={
                  <ChatInputTools
                    disabled={!canCompose}
                    attachDisabled={!canCompose || preparing || sending}
                    onInsert={insertText}
                    onAttach={() => fileInput.current?.click()}
                  />
                }
              />
              {fileError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 border-t border-[#fecdca] bg-[#fef3f2] px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#b42318] dark:border-[#7a271a] dark:bg-[#3b1412] dark:text-[#fda29b]"
                >
                  <span aria-hidden="true">⚠️</span>
                  <span className="min-w-0 flex-1">{fileError}</span>
                  <button
                    type="button"
                    className="grid size-6 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-lg leading-none text-inherit hover:bg-[#fee4e2]"
                    aria-label="Đóng thông báo"
                    onClick={() => setFileError('')}
                  >
                    ×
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
            </div>
          )}
        </>
      )}
      {connectFor &&
        connectFor !== 'messenger' &&
        connectFor !== 'discord' &&
        (() => {
          const controller = controllers[connectFor];
          const Form = controller.ConnectForm;
          return (
            <dialog
              className={ui.dialog + ' w-[min(480px,calc(100%-32px))]! p-6 focus:outline-none' + (connectFor === 'telegram' ? ' max-h-[calc(100dvh-32px)] overflow-y-auto' : '')}
              data-channel-connect
              tabIndex={-1}
              ref={(node) => {
                if (node && !node.open) {
                  node.showModal();
                  node.focus();
                }
              }}
              aria-label={`Thêm tài khoản ${controller.label}`}
              onCancel={(event) => {
                event.preventDefault();
                setConnectFor(null);
              }}
            >
              <h2 className="mb-4! text-lg! font-semibold">Thêm tài khoản {controller.label}</h2>
              <Form onDone={() => setConnectFor(null)} onCancel={() => setConnectFor(null)} />
            </dialog>
          );
        })()}
      {labelManager && (
        <ConversationLabels
          key={labelAccount}
          account={labelAccount}
          accountName={
            (labelOwner &&
              (external
                ? owners[external.channel].get(labelOwner)?.name
                : accounts.find((item) => item.id === labelOwner)?.name)) ||
            labelOwner ||
            ''
          }
          pinScope={pinScope}
          togglePin={filters.togglePin}
          onClose={() => setLabelManager(false)}
        />
      )}
      {!external && (
        <ConversationSidebarRight
          scope={chatScope(backgroundId, aiThread)}
          labels={current ? labelsOf(labelState, prefKey(selected, current)) : []}
          onRemoveLabel={(labelId) => current && toggleLabel(prefKey(selected, current), labelId)}
          onManageLabels={() => setLabelManager(true)}
          open={customerOpen}
          headingHeight={chatHeaderHeight}
          person={
            current
              ? {
                  profile,
                  name: current.name,
                  subtitle: `Zalo · ${current.group ? 'Nhóm' : 'Cá nhân'}`,
                  avatar: (
                    <ConversationAvatar
                      key={current.avatar || current.name}
                      name={current.name}
                      image={current.avatar}
                    />
                  ),
                }
              : null
          }
        >
          <ConversationAssets
            key={selected || 'empty'}
            images={sharedImages}
            files={sharedFiles}
            links={links}
            onDownload={(id) =>
              current ? onDownloadAttachment(current, id) : Promise.reject(new Error('Hội thoại không khả dụng.'))
            }
          />
        </ConversationSidebarRight>
      )}
      {external && external.channel !== 'mail' && (
        <ExternalPanelHost
          external={external}
          owners={owners[external.channel]}
          current={externalCurrent}
          labelState={labelState}
          onManageLabels={() => setLabelManager(true)}
          open={customerOpen}
          headingHeight={chatHeaderHeight}
        />
      )}
    </section>
  );
}
