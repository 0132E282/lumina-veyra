import { useId, useRef, useState, type ReactNode } from 'react';

const STORAGE_KEY = 'inbox-channel-order-v1';
const MIME = 'application/x-lumina-channel';

/** Lumina-only ordering, stored in this app profile and never sent to a chat provider. */
export function mergeChannelOrder(saved: unknown, defaults: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  if (Array.isArray(saved)) {
    for (const item of saved.slice(0, 100)) {
      if (typeof item !== 'string' || !/^[a-z0-9_-]{1,48}$/.test(item) || seen.has(item)) continue;
      seen.add(item);
      result.push(item);
    }
  }
  for (const item of defaults)
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  return result;
}
export function reorderChannel(order: readonly string[], source: string, target: string, after: boolean): string[] {
  if (source === target || !order.includes(source) || !order.includes(target)) return [...order];
  const next = order.filter((item) => item !== source);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source);
  return next;
}
function readOrder(defaults: readonly string[]) {
  try {
    return mergeChannelOrder(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'), defaults);
  } catch {
    return mergeChannelOrder([], defaults);
  }
}
export function useChannelOrder(defaults: readonly string[]) {
  const [order, setOrder] = useState(() => readOrder(defaults));
  const [announcement, setAnnouncement] = useState('');
  const current = useRef(order);
  const merged = mergeChannelOrder(order, defaults);
  current.current = merged;
  const dragging = useRef<string | null>(null);
  function move(source: string, target: string, after: boolean, name: string) {
    const next = reorderChannel(current.current, source, target, after);
    if (next.every((value, index) => value === current.current[index])) return;
    current.current = next;
    setOrder(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setAnnouncement(`Đã đổi vị trí ${name}.`);
    } catch {
      setAnnouncement(`Đã đổi vị trí ${name} trong phiên này; không lưu được trên máy.`);
    }
  }
  return { order: merged, announcement, dragging, move };
}

type Props = {
  id: string;
  name: string;
  previous?: string;
  next?: string;
  dragging: React.MutableRefObject<string | null>;
  move: (source: string, target: string, after: boolean, name: string) => void;
  trigger: ReactNode;
  children?: ReactNode;
};
/** Drag handle plus keyboard/touch menu; never wraps or intercepts the channel button. */
export function ChannelOrderItem({ id, name, previous, next, dragging, move, trigger, children }: Props) {
  const [menu, setMenu] = useState(false);
  const [over, setOver] = useState(false);
  const handle = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  function step(direction: 'up' | 'down') {
    const target = direction === 'up' ? previous : next;
    if (target) move(id, target, direction === 'down', name);
    setMenu(false);
    requestAnimationFrame(() => handle.current?.focus());
  }
  return (
    <div
      className="grid min-w-0"
      data-channel-order-id={id}
      onDragOver={(event) => {
        if (dragging.current && dragging.current !== id) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setOver(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        const source = dragging.current;
        setOver(false);
        if (!source || source === id || event.dataTransfer.getData(MIME) !== source) return;
        event.preventDefault();
        const rect = (
          event.currentTarget.querySelector('[data-channel-order-row]') || event.currentTarget
        ).getBoundingClientRect();
        move(source, id, event.clientY >= rect.top + rect.height / 2, source);
        dragging.current = null;
      }}
    >
      <div
        data-channel-order-row
        className={'relative flex min-w-0 items-center ' + (over ? 'outline-2 outline-(--blue)' : '')}
      >
        {trigger}
        <div
          className="relative flex-none"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menu) {
              event.preventDefault();
              setMenu(false);
              handle.current?.focus();
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenu(false);
          }}
        >
          <button
            type="button"
            ref={handle}
            draggable
            aria-label={`Sắp xếp ${name}`}
            aria-expanded={menu}
            {...(menu && { 'aria-controls': menuId })}
            aria-keyshortcuts="ArrowUp ArrowDown"
            title="Kéo để sắp xếp; dùng phím mũi tên hoặc bấm để di chuyển"
            className="grid size-7 cursor-grab place-items-center rounded-md border-0 bg-transparent text-[#667085] hover:bg-(--raised) focus-visible:outline-2 focus-visible:outline-(--blue) dark:text-(--muted)"
            onClick={() => setMenu((value) => !value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                step(event.key === 'ArrowUp' ? 'up' : 'down');
              } else if (event.key === 'Escape') setMenu(false);
            }}
            onDragStart={(event) => {
              dragging.current = id;
              setMenu(false);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData(MIME, id);
            }}
            onDragEnd={() => {
              dragging.current = null;
              setOver(false);
            }}
          >
            <span aria-hidden="true" className="text-base leading-none">
              ⋮⋮
            </span>
          </button>
          {menu && (
            <div
              id={menuId}
              role="group"
              aria-label={`Di chuyển ${name}`}
              className="absolute top-full right-0 z-30 grid min-w-40 gap-1 rounded-lg border border-(--line) bg-(--surface) p-1 shadow-lg"
            >
              <button
                type="button"
                disabled={!previous}
                className="rounded-md px-3 py-2 text-left text-sm disabled:opacity-40 hover:enabled:bg-(--raised) focus-visible:outline-2 focus-visible:outline-(--blue)"
                onClick={() => step('up')}
              >
                Di chuyển lên
              </button>
              <button
                type="button"
                disabled={!next}
                className="rounded-md px-3 py-2 text-left text-sm disabled:opacity-40 hover:enabled:bg-(--raised) focus-visible:outline-2 focus-visible:outline-(--blue)"
                onClick={() => step('down')}
              >
                Di chuyển xuống
              </button>
            </div>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}
