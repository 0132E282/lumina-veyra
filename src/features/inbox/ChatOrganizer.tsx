import type { ChannelId } from '@/features/inbox/channel';
import { createPortal } from 'react-dom';
import { NoteEditor, QuickTarget, ToolTarget } from '@/features/inbox/ConversationTools';
import { type Ref, useId, useLayoutEffect, useImperativeHandle, useContext, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '@/components/Icon';
import type { ChatMessageBase } from '@/features/inbox/ChatBubble';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { toMs } from '@/features/inbox/chat-time';

type Entry = { annotation?: string; id: string; text: string; author: string; at: number };
type Data = { nickname: string; pins: Entry[]; notes: Entry[] };
const empty: Data = { nickname: '', pins: [], notes: [] };
const cache = new Map<string, Data>();
const listeners = new Map<string, Set<() => void>>();
const storageKey = (scope: string) => 'veyra.organizer.v1.' + scope;

export function chatScope(account?: string, thread?: string) {
  return account && thread ? JSON.stringify([account, thread]) : undefined;
}
export function chatAccount(channel: ChannelId, id: string, personal?: string) {
  if (!id || channel === 'mail') return undefined;
  if (channel === 'messenger' && id === 'personal') return personal;
  return channel + ':' + id;
}
function read(scope: string) {
  if (!cache.has(scope)) {
    let data = empty;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(scope)) || 'null');
      if (typeof saved?.nickname === 'string' && Array.isArray(saved.pins) && Array.isArray(saved.notes)) data = saved;
    } catch { /* Empty on invalid local data. */ }
    cache.set(scope, data);
  }
  return cache.get(scope)!;
}
function write(scope: string, patch: Partial<Data>) {
  const next = { ...read(scope), ...patch };
  try { localStorage.setItem(storageKey(scope), JSON.stringify(next)); }
  catch { showChatNotice('Không lưu được thay đổi trên máy.'); return false; }
  cache.set(scope, next);
  listeners.get(scope)?.forEach(fn => fn());
  return true;
}
export function nicknameOf(account?: string, thread?: string) {
  const scope = chatScope(account, thread);
  return scope ? read(scope).nickname : '';
}
export function useOrganizer(scope?: string) {
  return useSyncExternalStore(fn => {
    if (!scope) return () => {};
    const set = listeners.get(scope) ?? new Set();
    listeners.set(scope, set);
    set.add(fn);
    return () => { set.delete(fn); if (!set.size) listeners.delete(scope); };
  }, () => scope ? read(scope) : empty);
}

export function ChatName({ scope, name }: { scope?: string; name: string }) {
  return useOrganizer(scope).nickname || name;
}

export function ThreadMeta({ time, pinned, unread }: { time: string; pinned?: boolean; unread?: boolean }) {
  return <span className="thread-meta">
    <time className="inbox-thread-time">{time}</time>
    {pinned && <span className="thread-pin" role="img" aria-label="Đã ghim hội thoại" title="Đã ghim hội thoại"><Icon name="pin" size={15} /></span>}
    {unread && <span className="sr-only">Chưa đọc</span>}
  </span>;
}

export function Nickname({ scope, name }: { scope: string; name: string }) {
  const { nickname } = useOrganizer(scope);
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  return <>
    <button type="button" className="nickname-button" title="Đặt biệt danh" aria-label="Đặt biệt danh" onClick={() => { setValue(nickname); dialog.current?.showModal(); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg>
    </button>
    <dialog ref={dialog} className="key-dialog chat-nickname" aria-label="Đặt biệt danh">
      <form onSubmit={e => { e.preventDefault(); if (write(scope, { nickname: value.trim() })) dialog.current?.close(); }}>
        <h2>Đặt biệt danh</h2>
        <input autoFocus maxLength={64} aria-label="Biệt danh" placeholder={name} value={value} onChange={e => setValue(e.target.value)} />
        <div className="key-dialog-actions">
          {nickname && <button type="button" className="chat-secondary-button" onClick={() => { if (write(scope, { nickname: '' })) dialog.current?.close(); }}>Bỏ biệt danh</button>}
          <button type="button" className="chat-secondary-button" onClick={() => dialog.current?.close()}>Hủy</button>
          <button className="button button-primary" disabled={!value.trim()}>Lưu</button>
        </div>
      </form>
    </dialog>
  </>;
}

// Personal Messenger uses a position as its message ID. Check sender and
// content as well so reloading a different slice cannot jump to another text.
export function entryId(m: ChatMessageBase) {
  return JSON.stringify([m.id, m.self, m.senderId ?? m.sender, m.text.slice(0, 160), m.kind, m.timestamp]);
}
function excerpt(m: ChatMessageBase): Entry {
  return { id: entryId(m), author: m.self ? 'Bạn' : m.sender, text: m.text.trim() || (m.kind === 'file' ? 'Tệp đính kèm' : 'Ảnh / video'), at: toMs(m.timestamp) };
}
export function saveMessage(scope: string, m: ChatMessageBase, kind: 'pins' | 'notes') {
  const entry = excerpt(m);
  const list = read(scope)[kind];
  const found = list.some(item => item.id === entry.id);
  if (found && kind === 'notes') { showChatNotice('Tin nhắn đã có trong ghi chú.'); return; }
  const next = found ? list.filter(item => item.id !== entry.id) : [entry, ...list];
  if (write(scope, { [kind]: next })) showChatNotice(kind === 'notes' ? 'Đã lưu vào ghi chú hội thoại' : found ? 'Đã bỏ ghim' : 'Đã ghim tin nhắn');
}

export function SavedItems({ scope, jump, ref }: { ref: Ref<(message: ChatMessageBase, anchor: HTMLElement) => void>; scope: string; jump: (id: string) => void }) {
  const target = useContext(ToolTarget);
  const quick = useContext(QuickTarget);
  const { pins, notes } = useOrganizer(scope);
  const dialog = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!anchor || !panel) return;
    function place() {
      if (!panel || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      if (!anchor.isConnected || rect.bottom < 0 || rect.top > window.innerHeight) {
        panel.hidePopover();
        return;
      }
      const below = window.innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const up = below < 285 && above > below;
      const left = Math.max(8, rect.left);
      Object.assign(panel.style, {
        left: `min(${left}px, 100vw - var(--saved-width) - 8px)`,
        top: up ? 'auto' : rect.bottom + 8 + 'px',
        bottom: up ? window.innerHeight - rect.top + 8 + 'px' : 'auto',
        maxHeight: Math.min(520, Math.max(0, up ? above : below)) + 'px',
      });
    }
    place();
    panel.scrollTop = 0;
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      for (const prop of ['left', 'top', 'bottom', 'max-height']) panel.style.removeProperty(prop);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);
  const [text, setText] = useState('');
  const [quote, setQuote] = useState<Entry | null>(null);
  const [annotation, setAnnotation] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const title = 'Ghi chú và tin ghim';
  function editPin(entry: Entry) {
    setQuote(entry);
    setAnnotation(notes.find(note => note.id === entry.id)?.annotation ?? '');
    if (dialog.current) dialog.current.scrollTop = 0;
    requestAnimationFrame(() => editor.current?.focus());
  }
  useImperativeHandle(ref, () => (message, button) => {
    setAnchor(button);
    dialog.current?.showPopover();
    editPin(excerpt(message));
  }, [notes]);
  const noteEditor = useContext(NoteEditor);
  useImperativeHandle(noteEditor, () => () => {
    setAnchor(null);
    setQuote(null);
    dialog.current?.showPopover();
    editor.current?.focus({ preventScroll: true });
  }, []);
  const alreadyPinned = quote && pins.some(pin => pin.id === quote.id);
  const draft = quote ? annotation : text;
  const canSave = !!draft.trim() || (!!quote && !alreadyPinned);
  function submit() {
    if (!canSave) return;
    if (!quote) {
      if (write(scope, { notes: [{ id: crypto.randomUUID(), author: 'Bạn', at: Date.now(), text: text.trim() }, ...notes] })) setText('');
      return;
    }
    const note = { ...quote, annotation: annotation.trim() };
    if (write(scope, {
      pins: alreadyPinned ? pins : [quote, ...pins],
      notes: note.annotation ? [note, ...notes.filter(item => item.id !== quote.id)] : notes,
    })) {
      setQuote(null);
      setAnnotation('');
      if (!alreadyPinned) {
        dialog.current?.hidePopover();
        showChatNotice('Đã ghim tin nhắn');
      }
    }
  }
  const entries = useMemo(() => {
    const pinned = new Set(pins.map(item => item.id));
    const noted = new Map(notes.map(item => [item.id, item]));
    return [
      ...pins.map(item => ({ item, pin: true, note: noted.get(item.id) })),
      ...notes.filter(item => !pinned.has(item.id)).map(item => ({ item, pin: false, note: item })),
    ];
  }, [pins, notes]);
  const trigger = (button: HTMLElement) => {
    if (dialog.current?.matches(':popover-open')) return;
    setAnchor(button);
  };
  const first = pins[0];
  return <>
    {quick && createPortal(<button type="button" className="conversation-chat-input-tool quick-note"
      aria-label="Tạo ghi chú" title="Tạo ghi chú" aria-haspopup="dialog"
      onClick={() => noteEditor?.current?.()}><Icon name="file" size={19} /></button>, quick)}
    {target && createPortal(<button type="button" className="saved-button" aria-haspopup="dialog" popoverTarget={panelId}>
      <Icon name="file" size={18} />{title} <span>{entries.length}</span><Icon name="chevron" size={16} />
    </button>, target)}
    {first && <div className="chat-pin-strip">
      <button onClick={() => jump(first.id)}><Icon name="pin" size={16}/><span>{first.text}</span></button>
      <button aria-haspopup="dialog" popoverTarget={panelId} onClick={e => trigger(e.currentTarget)}>Tin đã ghim ({pins.length})<Icon name="chevron" size={16} /></button>
    </div>}
    <div id={panelId} ref={dialog} popover="auto" role="dialog" className="key-dialog chat-saved" data-centered={!anchor} aria-label={title}
      onBeforeToggle={e => {
        if (e.newState === 'closed') { setAnchor(null); setQuote(null); }
        else e.currentTarget.scrollTop = 0;
      }}>
      <div className="saved-heading"><h2>{quote ? (alreadyPinned ? 'Ghi chú cho tin ghim' : 'Ghim tin nhắn') : title}</h2><button aria-label="Đóng" type="button" onClick={() => dialog.current?.hidePopover()}><Icon name="close" size={20} /></button></div>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        {quote && <blockquote><strong>{quote.author}</strong>{quote.text}</blockquote>}
        <textarea ref={editor} aria-label="Nội dung ghi chú" placeholder={quote ? 'Ghi chú cho tin nhắn (tùy chọn)…' : 'Viết ghi chú mới…'} maxLength={4000} value={draft} onChange={e => (quote ? setAnnotation : setText)(e.target.value)} />
        <footer><small>Chỉ lưu trên máy này</small>
          {quote && <button type="button" className="chat-secondary-button" onClick={() => alreadyPinned ? setQuote(null) : dialog.current?.hidePopover()}>Hủy</button>}
          <button className="button button-primary" disabled={!canSave}>{quote ? (alreadyPinned ? 'Lưu ghi chú' : draft.trim() ? 'Ghim và lưu' : 'Ghim') : 'Tạo ghi chú'}</button>
        </footer>
      </form>
      {!quote && !entries.length && <p className="saved-empty">Bạn cũng có thể chọn “Ghim tin nhắn” trong menu của tin nhắn.</p>}
      {!quote && entries.map(({ item, pin, note }) => <article key={item.id}>
        <small><Icon name={pin ? 'pin' : 'file'} size={15} />{item.author} {item.at ? '· ' + new Date(item.at).toLocaleString('vi-VN') : ''}</small>
        {note?.annotation ? <><blockquote>{item.text}</blockquote><p>{note.annotation}</p></> : <p>{item.text}</p>}
        {pin && <button onClick={() => editPin(item)}>{note?.annotation ? 'Sửa ghi chú' : 'Thêm ghi chú'}</button>}
        {pin && <>
          <button onClick={() => { dialog.current?.hidePopover(); jump(item.id); }}>Đến tin nhắn</button>
          <button onClick={() => write(scope, { pins: pins.filter(row => row.id !== item.id) })}>Bỏ ghim</button>
        </>}
        {note && <button onClick={() => write(scope, { notes: notes.filter(row => row.id !== item.id) })}>Xóa ghi chú</button>}
      </article>)}
    </div>
  </>;
}
