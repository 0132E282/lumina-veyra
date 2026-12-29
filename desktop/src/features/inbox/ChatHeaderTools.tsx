import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import type { ThreadPref } from '@/features/inbox/channel';
import { ChatMute } from '@/features/inbox/ChatMute';
import { ChatName, chatScope } from '@/features/inbox/ChatOrganizer';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationSettings, type ReplySettings } from '@/features/inbox/ConversationSettings';
import { NoteEditor, ToolTarget } from '@/features/inbox/ConversationTools';
import { labelsOf, toggleLabel, useLabels } from '@/features/inbox/labels';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { useContext, useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';

const headerBtn =
  '[&_button]:inline-flex [&_button]:h-[38px] [&_button]:w-[38px] [&_button]:cursor-pointer [&_button]:items-center [&_button]:justify-center [&_button]:rounded-md [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-inherit [&_button:hover]:bg-[#f0f5fd] [&_button:hover]:text-[#1254bc] dark:[&_button:hover]:bg-(--raised) dark:[&_button:hover]:text-(--blue) [&_button[aria-expanded=true]]:bg-[#e5f1ff] [&_button[aria-expanded=true]]:text-[#075ce3] dark:[&_button[aria-expanded=true]]:bg-(--blue-soft) dark:[&_button[aria-expanded=true]]:text-(--blue) [&_button:disabled]:opacity-40 @max-[380px]:[&_button]:h-[34px] @max-[380px]:[&_button]:w-8';
const shortcutBtn =
  '[&>button]:inline-flex [&>button]:h-6 [&>button]:min-w-[25px] [&>button]:cursor-pointer [&>button]:items-center [&>button]:justify-center [&>button]:rounded-md [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-1 [&>button]:py-0 [&>button]:text-inherit [&>button:hover]:bg-[#f0f5fd] [&>button:hover]:text-[#1254bc] dark:[&>button:hover]:bg-(--raised) dark:[&>button:hover]:text-(--blue)';
const pinItem =
  '[&_button]:flex! [&_button]:h-10! [&_button]:w-full! [&_button]:justify-start! [&_button]:gap-2.5! [&_button]:px-2.5! [&_button]:text-[15px]! [&_button:hover]:bg-(--blue-soft)! [&_button:hover]:text-(--blue)! [&_button:first-child_svg]:text-(--blue) [&_button:last-child:not(:first-child)_svg]:text-[#d68a15]';
const searchBtn = '[&_button]:h-[30px]! [&_button]:w-[30px]! [&_button]:flex-none [&_button]:text-[17px]';

function ThreadLabels({ id, manage }: { id: string; manage?: () => void }) {
  const state = useLabels();
  const selected = labelsOf(state, id);
  const names = selected.map((label) => label.name).join(', ');
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="gap-[5px] text-sm [&>svg]:flex-none [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap"
        type="button"
        aria-label="Gắn nhãn hội thoại"
        aria-haspopup="dialog"
        title={names || 'Gắn nhãn hội thoại'}
        onClick={() => dialog.current?.showModal()}
      >
        {!selected.length && (
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 5h12l6 7-6 7H3Z" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
        )}
        <span>
          {selected.length
            ? selected.map((label) => (
                <span className="mr-[9px] inline-flex items-center gap-[5px] align-middle" key={label.id}>
                  <i
                    className="size-3 rounded-xs [clip-path:polygon(0_8%,65%_8%,100%_50%,65%_92%,0_92%)]"
                    style={{ backgroundColor: label.color }}
                  />
                  {label.name}
                </span>
              ))
            : 'Gắn nhãn'}
        </span>
      </button>
      <dialog
        className={
          ui.dialog +
          ' max-h-[80dvh] overflow-auto [&_button]:text-[15px] [&_label]:flex [&_label]:cursor-pointer [&_label]:items-center [&_label]:gap-2.5 [&_label]:py-2.5 [&_label]:text-[15px] [&_i]:size-2.5 [&_i]:rounded-full'
        }
        ref={dialog}
        aria-label="Gắn nhãn hội thoại"
      >
        <h2>Gắn nhãn hội thoại</h2>
        {state.labels.map((label) => (
          <label key={label.id}>
            <input type="checkbox" checked={selected.includes(label)} onChange={() => toggleLabel(id, label.id)} />
            <i style={{ backgroundColor: label.color }} />
            {label.name}
          </label>
        ))}
        {!state.labels.length && <p>Chưa có nhãn.</p>}
        <div className={ui.dialogActions}>
          {manage && (
            <button
              className={`${ui.button} ${ui.buttonSecondary}`}
              onClick={() => {
                dialog.current?.close();
                manage();
              }}
            >
              Quản lý nhãn
            </button>
          )}
          <button className={`${ui.button} ${ui.btnPrimaryTone}`} onClick={() => dialog.current?.close()}>
            Xong
          </button>
        </div>
      </dialog>
    </>
  );
}

// Marks the n-th bubble of the open conversation as the search hit and scrolls to it; returns the undo.
function highlightSearchHit(anchor: HTMLElement | null, target: number) {
  const row = anchor?.closest('[data-inbox-main]')?.querySelectorAll('[data-chat-area] [data-bubble-row]')[target];
  if (!row) return;
  row.setAttribute('data-search-hit', '');
  row.scrollIntoView({ block: 'center' });
  return () => row.removeAttribute('data-search-hit');
}

function Search({ messages }: { messages: ReplySettings['messages'] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const term = query.trim().toLocaleLowerCase('vi');
  // Only the message list and the term decide the hits; stepping through them (index) must not rescan the conversation.
  const matches = useMemo(() => {
    const found: number[] = [];
    if (term)
      messages.forEach((replyMessage, at) => {
        if (replyMessage.text.toLocaleLowerCase('vi').includes(term)) found.push(at);
      });
    return found;
  }, [messages, term]);
  const position = index % (matches.length || 1);
  const target = matches[matches.length - 1 - position];
  useEffect(() => {
    if (target == null) return;
    return highlightSearchHit(ref.current, target);
  }, [target, term]);
  function close() {
    setOpen(false);
    setQuery('');
    setIndex(0);
  }
  function handleSearchKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') close();
    if (event.key === 'Enter') setIndex(position + 1);
  }
  return (
    <div ref={ref}>
      <button
        type="button"
        title="Tìm trong hội thoại"
        aria-label="Tìm trong hội thoại"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="8" />
          <path d="M16 16l6 6" />
        </svg>
      </button>
      {open && (
        <div
          className={`absolute top-[calc(100%+6px)] right-2 z-[8] flex w-[min(408px,calc(100%-16px))] items-center gap-1.5 rounded-[13px] border border-(--line) bg-white py-1.5 pr-2 pl-3.5 text-[13px] text-(--muted) shadow-[0_5px_18px_#1524401f] focus-within:border-(--blue) focus-within:shadow-[0_4px_18px_#15244020] dark:bg-(--surface) dark:text-(--muted) [&_input]:min-w-0 [&_input]:flex-1 [&_input]:border-none [&_input]:bg-transparent [&_input]:px-1 [&_input]:py-2 [&_input]:text-[15px] [&_input]:text-(--ink) [&_input:focus-visible]:shadow-none [&_input:focus-visible]:outline-none [&_span]:whitespace-nowrap [&_span]:tabular-nums ${searchBtn}`}
          onKeyDown={handleSearchKeyDown}
        >
          <input
            autoFocus
            aria-label="Tìm trong hội thoại"
            placeholder="Tìm trong hội thoại"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
          />
          {term && (
            <span aria-live="polite">
              {matches.length ? position + 1 : 0}/{matches.length}
            </span>
          )}
          <button
            aria-label="Kết quả trước"
            disabled={!matches.length}
            onClick={() => setIndex(position + matches.length - 1)}
          >
            ↑
          </button>
          <button aria-label="Kết quả sau" disabled={!matches.length} onClick={() => setIndex(position + 1)}>
            ↓
          </button>
          <button aria-label="Đóng tìm kiếm" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}

function PinMenu({ pinned, toggle, scope }: { pinned: boolean; toggle: () => void; scope?: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const editor = useContext(NoteEditor);
  const id = useId();
  const label = pinned ? 'Bỏ ghim hội thoại' : 'Ghim hội thoại';
  return (
    <>
      <button
        type="button"
        className="data-[pinned=true]:bg-(--blue-soft)! data-[pinned=true]:text-(--blue)! has-[+:popover-open]:bg-(--blue-soft)! has-[+:popover-open]:text-(--blue)!"
        title="Ghim và ghi chú"
        aria-label="Ghim và ghi chú"
        aria-haspopup="menu"
        popoverTarget={id}
        data-pinned={pinned}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (menu.current) {
            menu.current.style.top = rect.bottom + 6 + 'px';
            menu.current.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 232)) + 'px';
          }
        }}
      >
        <Icon name="pin" size={21} />
      </button>
      <div
        id={id}
        popover="auto"
        ref={menu}
        className={`fixed inset-auto m-0 w-[min(224px,calc(100vw-16px))] rounded-xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_8px_26px_#0002] ${pinItem}`}
        role="menu"
        aria-label="Ghim và ghi chú"
      >
        <button
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            toggle();
          }}
        >
          <Icon name="pin" />
          {label}
        </button>
        {scope && editor && (
          <button
            role="menuitem"
            onClick={() => {
              menu.current?.hidePopover();
              editor.current?.();
            }}
          >
            <Icon name="file" />
            Tạo ghi chú
          </button>
        )}
      </div>
    </>
  );
}

type HeaderProps = {
  open: boolean;
  onToggle?: () => void;
  onCall?: (kind: 'voice' | 'video') => void;
  backgroundId?: string;
  aiAccounts?: { id: string; name: string }[];
  replySettings?: ReplySettings;
  labelKey?: string;
  prefs?: Record<string, ThreadPref>;
  onPref?: (id: string, patch: ThreadPref) => void;
  manageLabels?: () => void;
  profile?: Profile;
  headerRef: Ref<HTMLElement>;
  thread?: {
    name: string;
    avatar?: string;
    /** A channel of a server: shown by name only, without a picture. */ space?: string;
  } | null;
  subtitle: string;
  /** Opens the chat as an in-app small window. */
  onPopout?: () => void;
};

export function ConversationChatHeader({
  headerRef,
  thread,
  profile,
  backgroundId,
  aiAccounts,
  replySettings,
  labelKey,
  prefs,
  onPref,
  manageLabels,
  subtitle,
  onPopout,
  open,
  onToggle,
  onCall,
}: HeaderProps) {
  const scope = chatScope(backgroundId, replySettings?.thread);
  const slot = useContext(ToolTarget);
  const target = open && scope ? slot : null;
  const pinned = !!(labelKey && prefs?.[labelKey]?.pinned);
  const toggleTitle = open ? 'Ẩn thông tin hội thoại' : 'Hiện thông tin hội thoại';
  function renderThreadSummary() {
    return (
      <div className="min-w-0 flex-[1_1_116px] [&_h2]:truncate [&_p]:mt-0.5 [&_p]:truncate [&_p]:text-sm [&_p]:leading-[1.4] [&_p]:text-[#667085] dark:[&_p]:text-(--muted)">
        <div className="flex items-center gap-[5px]">
          <h2 className="m-0 text-lg leading-[1.4] font-semibold text-[#102343] dark:text-(--ink)" title={subtitle}>
            {thread ? <ChatName scope={scope} name={thread.name} /> : 'Chọn hội thoại'}
          </h2>
          {thread && onPopout && (
            <button
              type="button"
              className="grid size-[26px] flex-none cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-(--muted) hover:bg-(--blue-soft) hover:text-(--blue)"
              aria-label={'Mở trong cửa sổ nhỏ'}
              title={'Mở trong cửa sổ nhỏ'}
              onClick={onPopout}
            >
              <Icon name="popout" size={16} />
            </button>
          )}
        </div>
        {thread && labelKey ? (
          <div
            className={`-ml-1 mt-0.5 flex items-center gap-[3px] text-[#627491] dark:text-(--muted) ${shortcutBtn}`}
            key={labelKey}
          >
            <ThreadLabels id={labelKey} manage={manageLabels} />
            {scope && backgroundId && replySettings && (
              <ConversationSettings
                profile={profile}
                account={backgroundId}
                accounts={aiAccounts}
                labelKey={labelKey}
                target={target}
                key={scope}
                scope={scope}
                reply={replySettings}
              />
            )}
          </div>
        ) : (
          <p>{subtitle}</p>
        )}
      </div>
    );
  }
  function renderToolbar() {
    function renderSidebarToggle() {
      return (
        onToggle && (
          <button
            type="button"
            aria-label={toggleTitle}
            aria-expanded={open}
            aria-controls="unified-customer-panel"
            title={toggleTitle}
            onClick={onToggle}
          >
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <rect x="2" y="3" width="20" height="18" rx="3" />
              <path d="M14 3h5q3 0 3 3v12q0 3-3 3h-5Z" fill={open ? 'currentColor' : 'none'} />
            </svg>
          </button>
        )
      );
    }
    return (
      <div
        className={`ml-auto flex flex-none items-center gap-[3px] @max-[380px]:gap-0 dark:text-(--ink) ${headerBtn}`}
      >
        {thread && scope && <ChatMute key={'mute:' + scope} scope={scope} />}
        {thread && labelKey && onPref && (
          <PinMenu
            key={labelKey}
            {...(scope && { scope })}
            pinned={pinned}
            toggle={() => onPref(labelKey, { pinned: !pinned })}
          />
        )}
        {onCall && (
          <>
            <button type="button" aria-label="Gọi thoại" title="Gọi thoại" onClick={() => onCall('voice')}>
              <Icon name="phone" size={21} />
            </button>
            <button type="button" aria-label="Gọi video" title="Gọi video" onClick={() => onCall('video')}>
              <Icon name="camera" size={22} />
            </button>
          </>
        )}
        {replySettings && <Search key={scope} messages={replySettings.messages} />}
        {renderSidebarToggle()}
      </div>
    );
  }
  return (
    <header
      ref={headerRef}
      className="relative flex min-h-[72px] shrink-0 flex-wrap items-center gap-3 border-b border-[#e4e7ec] bg-white px-4 py-2 text-[#102343] @max-[380px]:gap-1.5 @max-[380px]:px-2 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) [&>button_[data-avatar]]:size-[50px] @max-[380px]:[&>button_[data-avatar]]:size-[38px]"
    >
      {thread?.space ? null : profile ? (
        <ProfileAvatar profile={profile} />
      ) : (
        thread && <ConversationAvatar name={thread.name} image={thread.avatar} />
      )}
      {renderThreadSummary()}
      {renderToolbar()}
    </header>
  );
}
