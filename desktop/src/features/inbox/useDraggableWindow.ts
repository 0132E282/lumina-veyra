import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import {
  clampOffset,
  parsePositions,
  POS_STORAGE_KEY,
  serializePositions,
  withPosition,
  type Offset,
} from './dock-position';

// Source/storage: window offsets are Lumina-only UI preferences, kept in localStorage per window key
// (channel + account + conversation); they never touch platform data.
const KEY_STEP = 16;
let topZ = 60;

function load(key: string): Offset {
  try {
    return parsePositions(localStorage.getItem(POS_STORAGE_KEY))[key] ?? { x: 0, y: 0 };
  } catch {
    return { x: 0, y: 0 };
  }
}
function save(key: string, offset: Offset) {
  try {
    const map = parsePositions(localStorage.getItem(POS_STORAGE_KEY));
    localStorage.setItem(POS_STORAGE_KEY, serializePositions(withPosition(map, key, offset)));
  } catch {
    /* storage unavailable: the position just is not remembered */
  }
}

export function useDraggableWindow(key: string) {
  const ref = useRef<HTMLElement>(null);
  const [offset, setOffset] = useState<Offset>(() => load(key));
  const [z, setZ] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const [lifted, setLifted] = useState(false);
  const live = useRef(offset);
  const frame = useRef(0);
  const drag = useRef<{ id: number; px: number; py: number; start: Offset } | null>(null);

  const apply = useCallback((next: Offset) => {
    live.current = next;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = ref.current;
      if (el) el.style.translate = `${next.x}px ${next.y}px 0`;
    });
  }, []);

  const clamp = useCallback((next: Offset) => {
    const el = ref.current;
    if (!el) return next;
    const rect = el.getBoundingClientRect();
    const cur = live.current;
    return clampOffset(
      next,
      { left: rect.left - cur.x, top: rect.top - cur.y, width: rect.width },
      { width: window.innerWidth, height: window.innerHeight },
    );
  }, []);

  const commit = useCallback(
    (next: Offset) => {
      const clamped = clamp(next);
      apply(clamped);
      setOffset(clamped);
      save(key, clamped);
    },
    [apply, clamp, key],
  );

  // Window key changed (another conversation): restore that window's saved spot.
  useEffect(() => {
    const saved = load(key);
    live.current = saved;
    setOffset(saved);
  }, [key]);

  // Keep the window reachable after the browser window shrinks (and once layout is known).
  useEffect(() => {
    const fit = () => {
      const cur = live.current;
      const next = clamp(cur);
      if (next.x !== cur.x || next.y !== cur.y) {
        apply(next);
        setOffset(next);
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      cancelAnimationFrame(frame.current);
    };
  }, [apply, clamp, offset]);

  // Floating = moved off the default spot or not touching the viewport bottom (square bottom corners would look cut off).
  useEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      setLifted(window.innerHeight - el.getBoundingClientRect().bottom > 2);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [offset]);

  const floating = offset.y !== 0 || lifted;

  const raise = () => setZ(++topZ);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    raise();
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,a,input')) return;
    drag.current = { id: e.pointerId, px: e.clientX, py: e.clientY, start: live.current };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    apply(clamp({ x: d.start.x + e.clientX - d.px, y: d.start.y + e.clientY - d.py }));
  };
  const end = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    commit(live.current);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!e.altKey || e.target !== e.currentTarget) return;
    const step: number[] | undefined = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    }[e.key];
    if (!step) return;
    e.preventDefault();
    commit({ x: live.current.x + (step[0] ?? 0), y: live.current.y + (step[1] ?? 0) });
  };

  const style: CSSProperties = {
    translate: `${offset.x}px ${offset.y}px 0`,
    ...(z ? { zIndex: z } : null),
  };
  return {
    windowProps: { ref, style, onPointerDownCapture: raise, 'data-floating': floating || undefined },
    headerProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick: (e: React.MouseEvent<HTMLElement>) => {
        if ((e.target as HTMLElement).closest('button,a,input')) return;
        commit({ x: 0, y: 0 });
      },
      onKeyDown,
      tabIndex: 0,
      'aria-label': 'Kéo để di chuyển cửa sổ, hoặc Alt+mũi tên',
      'data-dragging': dragging || undefined,
    },
  };
}
