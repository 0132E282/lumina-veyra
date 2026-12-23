import { ChatMute } from '@/features/inbox/ChatMute';
import { ChatName, chatScope } from '@/features/inbox/ChatOrganizer';
import type { ThreadPref } from '@/features/inbox/channel';
import { NoteEditor, ToolTarget } from '@/features/inbox/ConversationTools';
import { useId, useContext, useEffect, useRef, useState, type Ref } from 'react';
import { ConversationSettings, type ReplySettings } from '@/features/inbox/ConversationSettings';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { labelsOf, toggleLabel, useLabels } from '@/features/inbox/labels';
import { Icon } from '@/components/Icon';

function ThreadLabels({ id, manage }: { id: string; manage?: () => void }) {
  const state = useLabels();
  const selected = labelsOf(state, id);
  const names = selected.map(label => label.name).join(', ');
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="header-label-button" type="button" aria-label="Gắn nhãn hội thoại" aria-haspopup="dialog" title={names || 'Gắn nhãn hội thoại'}
      onClick={() => dialog.current?.showModal()}>
      {!selected.length && <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h12l6 7-6 7H3Z" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinejoin="round" /></svg>}
      <span>{selected.length ? selected.map(label => <span className="header-label-name" key={label.id}>
        <i style={{ backgroundColor: label.color }} />{label.name}
      </span>) : 'Gắn nhãn'}</span>
    </button>
    <dialog className="key-dialog header-labels" ref={dialog} aria-label="Gắn nhãn hội thoại">
      <h2>Gắn nhãn hội thoại</h2>
      {state.labels.map(label => <label key={label.id}>
        <input type="checkbox" checked={selected.includes(label)} onChange={() => toggleLabel(id, label.id)} />
        <i style={{ backgroundColor: label.color }} />{label.name}
      </label>)}
      {!state.labels.length && <p>Chưa có nhãn.</p>}
      <div className="key-dialog-actions">
        {manage && <button className="chat-secondary-button" onClick={() => { dialog.current?.close(); manage(); }}>Quản lý nhãn</button>}
        <button className="button button-primary" onClick={() => dialog.current?.close()}>Xong</button>
      </div>
    </dialog>
  </>;
}

function Search({ messages }: { messages: ReplySettings['messages'] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const term = query.trim().toLocaleLowerCase('vi');
  const matches: number[] = [];
  if (term) messages.forEach((m, i) => { if (m.text.toLocaleLowerCase('vi').includes(term)) matches.push(i); });
  const position = index % (matches.length || 1);
  const target = matches[matches.length - 1 - position];
  useEffect(() => {
    if (target === undefined) return;
    const row = ref.current?.closest('.inbox-main')?.querySelectorAll('.conversation-chat-area .chat-bubble-row')[target];
    if (!row) return;
    row.classList.add('chat-search-hit');
    row.scrollIntoView({ block: 'center' });
    return () => row.classList.remove('chat-search-hit');
  }, [target, term]);
  function close() { setOpen(false); setQuery(''); setIndex(0); }
  return <div className="header-search" ref={ref}>
    <button type="button" title="Tìm trong hội thoại" aria-label="Tìm trong hội thoại" aria-expanded={open} onClick={() => open ? close() : setOpen(true)}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8" /><path d="M16 16l6 6" /></svg></button>
    {open && <div className="header-search-box" onKeyDown={e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter') setIndex(position + 1);
    }}>
      <input autoFocus aria-label="Tìm trong hội thoại" placeholder="Tìm trong hội thoại" value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }} />
      {term && <span aria-live="polite">{matches.length ? position + 1 : 0}/{matches.length}</span>}
      <button aria-label="Kết quả trước" disabled={!matches.length} onClick={() => setIndex(position + matches.length - 1)}>↑</button>
      <button aria-label="Kết quả sau" disabled={!matches.length} onClick={() => setIndex(position + 1)}>↓</button>
      <button aria-label="Đóng tìm kiếm" onClick={close}><Icon name="close" /></button>
    </div>}
  </div>;
}

function PinMenu({ pinned, toggle, scope }: { pinned: boolean; toggle: () => void; scope?: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const editor = useContext(NoteEditor);
  const id = useId();
  const label = pinned ? 'Bỏ ghim hội thoại' : 'Ghim hội thoại';
  return <>
    <button type="button" className="header-pin" title="Ghim và ghi chú" aria-label="Ghim và ghi chú"
      aria-haspopup="menu" popoverTarget={id} data-pinned={pinned} onClick={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (menu.current) {
          menu.current.style.top = (rect.bottom + 6) + 'px';
          menu.current.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 232)) + 'px';
        }
      }}><Icon name="pin" size={21} /></button>
    <div id={id} popover="auto" ref={menu} className="header-pin-menu" role="menu" aria-label="Ghim và ghi chú">
      <button role="menuitem" onClick={() => { menu.current?.hidePopover(); toggle(); }}><Icon name="pin" />{label}</button>
      {scope && editor && <button role="menuitem" onClick={() => { menu.current?.hidePopover(); editor.current?.(); }}><Icon name="file" />Tạo ghi chú</button>}
    </div>
  </>;
}

type HeaderProps = {
  open: boolean;
  onToggle?: () => void;
  onCall?: (kind: 'voice' | 'video') => void;
  backgroundId?: string;
  replySettings?: ReplySettings;
  labelKey?: string;
  prefs?: Record<string, ThreadPref>;
  onPref?: (id: string, patch: ThreadPref) => void;
  manageLabels?: () => void;
  profile?: Profile;
  headerRef: Ref<HTMLElement>;
  thread?: { name: string; avatar?: string } | null;
  subtitle: string;
  onPopout?: () => void;
};

export function ConversationChatHeader({ headerRef, thread, profile, backgroundId, replySettings, labelKey, prefs, onPref, manageLabels, subtitle, onPopout, open, onToggle, onCall }: HeaderProps) {
  const scope = chatScope(backgroundId, replySettings?.thread);
  const slot = useContext(ToolTarget);
  const target = open && scope ? slot : null;
  const pinned = !!(labelKey && prefs?.[labelKey]?.pinned);
  const toggleTitle = open ? 'Ẩn thông tin hội thoại' : 'Hiện thông tin hội thoại';
  return <header ref={headerRef} className="conversation-chat-header">
    {profile ? <ProfileAvatar profile={profile} /> : thread && <ConversationAvatar name={thread.name} image={thread.avatar} />}
    <div className="conversation-chat-heading">
      <div className="chat-title-row">
        <h2 title={subtitle}>{thread ? <ChatName scope={scope} name={thread.name} /> : 'Chọn hội thoại'}</h2>
        {thread && onPopout && <button type="button" aria-label="Mở chat trong cửa sổ nhỏ" title="Mở chat trong cửa sổ nhỏ" onClick={onPopout}><Icon name="popout" size={16} /></button>}
      </div>
      {thread && labelKey ? <div className="header-shortcuts" key={labelKey}>
        <ThreadLabels id={labelKey} manage={manageLabels} />
        {scope && backgroundId && replySettings && <ConversationSettings profile={profile} account={backgroundId} labelKey={labelKey} target={target} key={scope} scope={scope} reply={replySettings} />}
      </div> : <p>{subtitle}</p>}
    </div>
    <div className="header-chat-actions">
      {thread && scope && <ChatMute key={"mute:" + scope} scope={scope} />}
      {thread && labelKey && onPref && <PinMenu key={labelKey} scope={scope} pinned={pinned} toggle={() => onPref(labelKey, { pinned: !pinned })} />}
      {onCall && <>
        <button type="button" aria-label="Gọi thoại" title="Gọi thoại" onClick={() => onCall('voice')}><Icon name="phone" size={21} /></button>
        <button type="button" aria-label="Gọi video" title="Gọi video" onClick={() => onCall('video')}><Icon name="camera" size={22} /></button>
      </>}
      {replySettings && <Search key={scope} messages={replySettings.messages} />}
      {onToggle && <button type="button" aria-label={toggleTitle} aria-expanded={open} aria-controls="unified-customer-panel" title={toggleTitle} onClick={onToggle}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="2" y="3" width="20" height="18" rx="3" /><path d="M14 3h5q3 0 3 3v12q0 3-3 3h-5Z" fill={open ? 'currentColor' : 'none'} /></svg>
      </button>}
    </div>
  </header>;
}
