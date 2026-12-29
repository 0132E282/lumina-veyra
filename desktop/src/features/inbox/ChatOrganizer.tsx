import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import type { ChatMessageBase } from '@/features/inbox/ChatBubble';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { NoteEditor, QuickTarget, ToolTarget } from '@/features/inbox/ConversationTools';
import { toolButton } from '@/features/inbox/VoiceRecorder';
import type { ChannelId } from '@/features/inbox/channel';
import { toMs } from '@/features/inbox/chat-time';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import {
  type Ref,
  useContext,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

type Entry = { annotation?: string; id: string; text: string; author: string; at: number };
type Data = { nickname: string; pins: Entry[]; notes: Entry[] };
const empty: Data = { nickname: '', pins: [], notes: [] };
const cache = new Map<string, Data>();
const listeners = new Map<string, Set<() => void>>();
const storageKey = (scope: string) => 'veyra.organizer.v1.' + scope;

export function chatScope(account?: string | null, thread?: string | null) {
  return account && thread ? JSON.stringify([account, thread]) : null;
}
export function chatAccount(channel: ChannelId, id: string, personal?: string) {
  if (!id || channel === 'mail') return null;
  if (channel === 'messenger' && isPersonalAccountId(id)) return personal ?? null;
  return channel + ':' + id;
}
function read(scope: string) {
  if (!cache.has(scope)) {
    let data = empty;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(scope)) || 'null');
      if (typeof saved?.nickname === 'string' && Array.isArray(saved.pins) && Array.isArray(saved.notes)) data = saved;
    } catch {
      /* Empty on invalid local data. */
    }
    cache.set(scope, data);
  }
  return cache.get(scope)!;
}
function write(scope: string, patch: Partial<Data>) {
  const next = { ...read(scope), ...patch };
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(next));
  } catch {
    showChatNotice('Không lưu được thay đổi trên máy.');
    return false;
  }
  cache.set(scope, next);
  listeners.get(scope)?.forEach((fn) => fn());
  return true;
}
/** Thêm một ghi chú (chỉ lưu trên máy, theo hội thoại) từ nơi khác, ví dụ lệnh "@veyra ghi chú". */
export function addChatNote(scope: string, text: string, author = 'Bạn') {
  const clean = text.trim();
  if (!clean) return false;
  return write(scope, {
    notes: [{ id: crypto.randomUUID(), author, at: Date.now(), text: clean }, ...read(scope).notes],
  });
}
export function nicknameOf(account?: string | null, thread?: string | null) {
  const scope = chatScope(account, thread);
  return scope ? read(scope).nickname : '';
}
export function useOrganizer(scope?: string | null) {
  return useSyncExternalStore(
    (fn) => {
      if (!scope) return () => {};
      const set = listeners.get(scope) ?? new Set();
      listeners.set(scope, set);
      set.add(fn);
      return () => {
        set.delete(fn);
        if (!set.size) listeners.delete(scope);
      };
    },
    () => (scope ? read(scope) : empty),
  );
}

export function ChatName({ scope, name }: { scope?: string | null; name: string }) {
  return useOrganizer(scope).nickname || name;
}

const nicknameDialog =
  'max-h-[80dvh] w-[min(450px,94vw)]! overflow-auto text-[15px] [&_button]:min-h-9! [&_button]:text-[15px]!';
const nicknameInput =
  'mx-0 my-3.5 w-full rounded-[9px] border border-[#cbd5e1] p-3 text-base! dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)';
const savedHeadingButton =
  'grid min-h-9 w-9 cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 text-2xl! text-(--muted)! hover:bg-(--blue-soft)';
const savedArticleButton =
  'min-h-9 cursor-pointer border-0 bg-transparent py-1 pr-3.5 pl-0 text-sm! text-(--blue)! hover:underline';
const savedQuote =
  'mt-3 mb-0 mx-0 max-h-[130px] overflow-auto rounded-lg border-l-[3px] border-l-(--blue) bg-[#f2f4f7] px-3 py-2.5 text-[15px] leading-snug [overflow-wrap:anywhere] whitespace-pre-wrap text-(--ink) dark:bg-black/20';
const savedText = 'my-2 [overflow-wrap:anywhere] whitespace-pre-wrap text-[#18243a] dark:text-(--ink)';
const stripButton =
  'flex cursor-pointer items-center gap-2 border-0 bg-transparent text-sm! whitespace-nowrap text-(--blue)! [&_svg]:flex-none';

export function ThreadMeta({ time, pinned, unread }: { time: string; pinned?: boolean; unread?: boolean }) {
  return (
    <span className="col-auto grid flex-none self-center justify-items-end gap-[5px] min-w-[26px] grid-rows-[16px_16px]">
      <time
        className={
          'min-h-4 self-start text-[13px] whitespace-nowrap group-hover/thread:invisible group-has-[button[aria-expanded=true]]/thread:invisible max-[700px]:hidden ' +
          (unread ? 'font-bold text-(--ink)' : 'text-[#667085] dark:text-(--muted)')
        }
      >
        {time}
      </time>
      {pinned && (
        <span
          className="row-start-2 inline-flex rotate-[32deg] text-(--blue) group-hover/thread:invisible group-has-[button[aria-expanded=true]]/thread:invisible"
          role="img"
          aria-label="Đã ghim hội thoại"
          title="Đã ghim hội thoại"
        >
          <Icon name="pin" size={15} />
        </span>
      )}
      {unread && <span className="sr-only">Chưa đọc</span>}
    </span>
  );
}

export function Nickname({ scope, name }: { scope: string; name: string }) {
  const { nickname } = useOrganizer(scope);
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  return (
    <>
      <button
        type="button"
        className="ml-1.5 inline-grid size-[25px] min-h-0 cursor-pointer place-items-center rounded-full border-0 bg-[#f2f4f7] align-middle text-[#475467] dark:bg-(--raised) dark:text-(--ink)"
        title="Đặt biệt danh"
        aria-label="Đặt biệt danh"
        onClick={() => {
          setValue(nickname);
          dialog.current?.showModal();
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
        </svg>
      </button>
      <dialog ref={dialog} className={ui.dialog + ' ' + nicknameDialog} aria-label="Đặt biệt danh">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (write(scope, { nickname: value.trim() })) dialog.current?.close();
          }}
        >
          <h2>Đặt biệt danh</h2>
          <input
            className={nicknameInput}
            autoFocus
            maxLength={64}
            aria-label="Biệt danh"
            placeholder={name}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <div className={ui.dialogActions}>
            {nickname && (
              <button
                type="button"
                className={ui.btnSecondary}
                onClick={() => {
                  if (write(scope, { nickname: '' })) dialog.current?.close();
                }}
              >
                Bỏ biệt danh
              </button>
            )}
            <button type="button" className={ui.btnSecondary} onClick={() => dialog.current?.close()}>
              Hủy
            </button>
            <button className={ui.btnPrimary} disabled={!value.trim()}>
              Lưu
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

// Personal Messenger uses a position as its message ID. Check sender and
// content as well so reloading a different slice cannot jump to another text.
export function entryId(chatMessageBase: ChatMessageBase) {
  return JSON.stringify([
    chatMessageBase.id,
    chatMessageBase.self,
    chatMessageBase.senderId ?? chatMessageBase.sender,
    chatMessageBase.text.slice(0, 160),
    chatMessageBase.kind,
    chatMessageBase.timestamp,
  ]);
}
function excerpt(chatMessageBase: ChatMessageBase): Entry {
  return {
    id: entryId(chatMessageBase),
    author: chatMessageBase.self ? 'Bạn' : chatMessageBase.sender,
    text: chatMessageBase.text.trim() || (chatMessageBase.kind === 'file' ? 'Tệp đính kèm' : 'Ảnh / video'),
    at: toMs(chatMessageBase.timestamp),
  };
}
export function saveMessage(scope: string, chatMessageBase: ChatMessageBase, kind: 'pins' | 'notes') {
  const entry = excerpt(chatMessageBase);
  const list = read(scope)[kind];
  const found = list.some((item) => item.id === entry.id);
  if (found && kind === 'notes') {
    showChatNotice('Tin nhắn đã có trong ghi chú.');
    return;
  }
  const next = found ? list.filter((item) => item.id !== entry.id) : [entry, ...list];
  if (write(scope, { [kind]: next }) && kind === 'notes') showChatNotice('Đã lưu vào ghi chú hội thoại');
}

function SavedEntryMeta({ item, pin }: { item: Entry; pin: boolean }) {
  return (
    <small className="flex items-center gap-1.5 text-[13px] text-(--muted) [&_svg]:text-(--blue)">
      <Icon name={pin ? 'pin' : 'file'} size={15} />
      {item.author} {item.at ? '· ' + new Date(item.at).toLocaleString('vi-VN') : ''}
    </small>
  );
}

export function SavedItems({
  scope,
  jump,
  ref,
}: {
  ref: Ref<(message: ChatMessageBase, anchor: HTMLElement) => void>;
  scope: string;
  jump: (id: string) => void;
}) {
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
    setAnnotation(notes.find((note) => note.id === entry.id)?.annotation ?? '');
    if (dialog.current) dialog.current.scrollTop = 0;
    requestAnimationFrame(() => editor.current?.focus());
  }
  useImperativeHandle(
    ref,
    () => (message, button) => {
      setAnchor(button);
      dialog.current?.showPopover();
      editPin(excerpt(message));
    },
    [notes],
  );
  const noteEditor = useContext(NoteEditor);
  useImperativeHandle(
    noteEditor,
    () => () => {
      setAnchor(null);
      setQuote(null);
      dialog.current?.showPopover();
      editor.current?.focus({ preventScroll: true });
    },
    [],
  );
  const alreadyPinned = quote && pins.some((pin) => pin.id === quote.id);
  const draft = quote ? annotation : text;
  const canSave = !!draft.trim() || (!!quote && !alreadyPinned);
  function submit() {
    if (!canSave) return;
    if (!quote) {
      if (
        write(scope, {
          notes: [{ id: crypto.randomUUID(), author: 'Bạn', at: Date.now(), text: text.trim() }, ...notes],
        })
      )
        setText('');
      return;
    }
    savePinnedNote(quote);
  }
  function savePinnedNote(quote: Entry) {
    const note = { ...quote, annotation: annotation.trim() };
    if (
      write(scope, {
        pins: alreadyPinned ? pins : [quote, ...pins],
        notes: note.annotation ? [note, ...notes.filter((item) => item.id !== quote.id)] : notes,
      })
    ) {
      setQuote(null);
      setAnnotation('');
      if (!alreadyPinned) dialog.current?.hidePopover();
    }
  }
  const entries = useMemo(() => {
    const noted = new Map(notes.map((item) => [item.id, item]));
    const pinned = new Set<string>();
    const entries = pins.map((item) => {
      pinned.add(item.id);
      return { item, pin: true, note: noted.get(item.id) ?? null };
    });
    for (const item of notes) {
      if (!pinned.has(item.id)) entries.push({ item, pin: false, note: item });
    }
    return entries;
  }, [pins, notes]);
  const trigger = (button: HTMLElement) => {
    if (dialog.current?.matches(':popover-open')) return;
    setAnchor(button);
  };
  const first = pins[0];
  function renderDialogHeader() {
    return (
      <div className="flex items-center justify-between gap-2.5 [overflow-wrap:anywhere]">
        <h2 className="m-0! text-[17px]! font-semibold!">
          {quote ? (alreadyPinned ? 'Ghi chú cho tin ghim' : 'Ghim tin nhắn') : title}
        </h2>
        <button
          className={savedHeadingButton}
          aria-label="Đóng"
          type="button"
          onClick={() => dialog.current?.hidePopover()}
        >
          <Icon name="close" size={20} />
        </button>
      </div>
    );
  }
  function renderFormActions() {
    return (
      <footer className="flex flex-wrap items-center justify-between gap-1.5 text-(--muted) [&_button]:min-h-9! [&_button]:px-3! [&_button]:text-sm!">
        <small className="mr-auto flex items-center gap-1.5 text-(--muted)">Chỉ lưu trên máy này</small>
        {quote && (
          <button
            type="button"
            className={ui.btnSecondary}
            onClick={() => (alreadyPinned ? setQuote(null) : dialog.current?.hidePopover())}
          >
            Hủy
          </button>
        )}
        <button className={ui.btnPrimary} disabled={!canSave}>
          {quote ? (alreadyPinned ? 'Lưu ghi chú' : draft.trim() ? 'Ghim và lưu' : 'Ghim') : 'Tạo ghi chú'}
        </button>
      </footer>
    );
  }
  function renderSavedItemsDialog() {
    return (
      <div
        id={panelId}
        ref={dialog}
        popover="auto"
        role="dialog"
        className={
          ui.dialog +
          ' fixed inset-auto m-0! max-h-[80dvh] w-(--saved-width)! max-w-none overflow-auto overscroll-contain border-(--line) bg-(--surface)! p-4! text-[15px] text-(--ink) shadow-[0_6px_28px_rgb(0_0_0/20%)]! [--saved-width:min(410px,calc(100vw-16px))] data-[centered=true]:inset-0 data-[centered=true]:m-auto! data-[centered=true]:h-fit data-[centered=true]:max-h-[min(540px,90dvh)] data-[centered=true]:backdrop:bg-[rgb(15_23_42/32%)]'
        }
        data-centered={!anchor}
        aria-label={title}
        onBeforeToggle={(event) => {
          if (event.newState === 'closed') {
            setAnchor(null);
            setQuote(null);
          } else event.currentTarget.scrollTop = 0;
        }}
      >
        {renderDialogHeader()}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {quote && (
            <blockquote className={savedQuote}>
              <strong className="mb-0.5 block text-sm font-semibold">{quote.author}</strong>
              <span className="line-clamp-4">{quote.text}</span>
            </blockquote>
          )}
          <textarea
            className="mt-3 mb-3 min-h-20 w-full resize-y rounded-lg border border-(--line) bg-white p-3 text-base! text-(--ink) placeholder:text-(--muted)/70 focus:border-(--blue) focus:ring-2 focus:ring-(--blue)/25 focus-visible:outline-none dark:bg-(--raised)"
            ref={editor}
            aria-label="Nội dung ghi chú"
            placeholder={quote ? 'Ghi chú cho tin nhắn (tùy chọn)…' : 'Viết ghi chú mới…'}
            maxLength={4000}
            value={draft}
            onChange={(event) => (quote ? setAnnotation : setText)(event.target.value)}
          />
          {renderFormActions()}
        </form>
        {!quote && !entries.length && (
          <p className="mx-0 mt-5 mb-0 text-sm leading-normal text-(--muted)">
            Bạn cũng có thể chọn “Ghim tin nhắn” trong menu của tin nhắn.
          </p>
        )}
        {!quote &&
          entries.map(({ item, pin, note }) => (
            <article className="mt-3 border-t border-(--line) pt-3" key={item.id}>
              <SavedEntryMeta item={item} pin={pin} />
              {note?.annotation ? (
                <>
                  <blockquote className={savedQuote}>{item.text}</blockquote>
                  <p className={savedText}>{note.annotation}</p>
                </>
              ) : (
                <p className={savedText}>{item.text}</p>
              )}
              {pin && (
                <button className={savedArticleButton} onClick={() => editPin(item)}>
                  {note?.annotation ? 'Sửa ghi chú' : 'Thêm ghi chú'}
                </button>
              )}
              {pin && (
                <>
                  <button
                    className={savedArticleButton}
                    onClick={() => {
                      dialog.current?.hidePopover();
                      jump(item.id);
                    }}
                  >
                    Đến tin nhắn
                  </button>
                  <button
                    className={savedArticleButton}
                    onClick={() => write(scope, { pins: pins.filter((row) => row.id !== item.id) })}
                  >
                    Bỏ ghim
                  </button>
                </>
              )}
              {note && (
                <button
                  className={savedArticleButton}
                  onClick={() => write(scope, { notes: notes.filter((row) => row.id !== item.id) })}
                >
                  Xóa ghi chú
                </button>
              )}
            </article>
          ))}
      </div>
    );
  }
  return (
    <>
      {quick &&
        createPortal(
          <button
            type="button"
            className={toolButton + ' order-1 text-[22px]! text-[#1d2939]!'}
            aria-label="Tạo ghi chú"
            title="Tạo ghi chú"
            aria-haspopup="dialog"
            onClick={() => noteEditor?.current?.()}
          >
            <Icon name="file" size={19} />
          </button>,
          quick,
        )}
      {target &&
        createPortal(
          <button
            type="button"
            className="order-[-1] [&>span]:ml-auto [&>span]:text-(--muted) [&>span]:tabular-nums [&>svg:last-child]:text-(--muted)"
            aria-haspopup="dialog"
            popoverTarget={panelId}
          >
            <Icon name="file" size={18} />
            {title} <span>{entries.length}</span>
            <Icon name="chevron" size={16} />
          </button>,
          target,
        )}
      {first && (
        <div
          data-pin-strip
          className="absolute inset-x-3 top-2.5 bottom-auto z-4 flex h-11 items-center gap-1.5 rounded-xl border border-(--line) bg-(--surface) px-2 py-[3px] shadow-[0_3px_14px_#0002,0_1px_3px_#0001]"
        >
          <button
            className={stripButton + ' min-w-0 flex-1 border-l-3 border-solid border-l-(--blue) p-[7px]'}
            onClick={() => jump(first.id)}
          >
            <Icon name="pin" size={16} />
            <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[#344054] dark:text-(--ink)">
              {first.text}
            </span>
          </button>
          <button
            className={stripButton + ' font-medium [&_svg]:text-(--muted)'}
            aria-haspopup="dialog"
            popoverTarget={panelId}
            onClick={(event) => trigger(event.currentTarget)}
          >
            Tin đã ghim ({pins.length})<Icon name="chevron" size={16} />
          </button>
        </div>
      )}
      {renderSavedItemsDialog()}
    </>
  );
}
