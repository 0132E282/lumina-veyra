import { Icon } from '@/components/Icon';
import { itemRange, layoutVideoTrack, totalDurationMs } from '@/features/editor/composition.ts';
import {
  MIN_ITEM_MS,
  TRACK_ORDER,
  createCharacterItem,
  itemDurationMs,
  type TimelineItem,
  type Timeline as TimelineModel,
  type TrackKind,
} from '@/features/editor/timelineModel.ts';
import { SNAP_MS, findItem, type EditorAction } from '@/features/editor/timelineState.ts';
import type { SceneClip } from '@/project';
import { useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent } from 'react';

// Lớp Tailwind dùng lặp lại. Nút trong timeline nằm trong khung workspace (container query @max-[860px] = cột trái hẹp).
const tlTool =
  'inline-flex h-9 items-center gap-[7px] rounded-lg border border-(--line) text-sm! text-(--ink) disabled:cursor-not-allowed disabled:opacity-75';
const toolBtn =
  'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[9px] border border-(--line) bg-(--surface) px-[11px] text-[13px]! text-(--ink) hover:enabled:bg-(--raised) disabled:cursor-not-allowed disabled:bg-(--surface) disabled:text-(--muted) disabled:opacity-60';
const narrowIcon = ' @max-[860px]:w-9 @max-[860px]:justify-center @max-[860px]:p-0';
const gutter = 'sticky left-0 z-5 box-border flex-none bg-white pl-3.5';
const handle = 'absolute inset-y-0 cursor-ew-resize';
const ITEM_TONE: Record<string, string> = {
  video: 'border-[#b9c8f2] bg-(--blue-soft) text-(--blue)',
  text: 'border-[#ead9a0] bg-[#fff4d6] text-[#7a5b00]',
  subtitle: 'border-[#ead9a0] bg-[#fff4d6] text-[#7a5b00]',
  audio: 'border-[#b4dcc1] bg-[#e4f6ea] text-[#22693a]',
  sticker: 'border-[#efbad3] bg-[#fde7f1] text-[#9b2c62]',
  character: 'border-[#b7c9f2] bg-[#e3ecff] text-[#2a4a9b]',
};

export const MIN_PX_PER_SEC = 10;
export const MAX_PX_PER_SEC = 400;
const GUTTER_PX = 132;
const TRIM_HANDLE_PX = 6;
const DRAG_THRESHOLD_PX = 3;
const STEPS_SEC = [0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600];
const TRACK_META: Record<TrackKind, { name: string; icon: string }> = {
  text: { name: 'Văn bản', icon: 'T' },
  video: { name: 'Video', icon: '▣' },
  sticker: { name: 'Sticker', icon: '☺' },
  character: { name: 'Nhân vật 3D', icon: '◉' },
  audio: { name: 'Âm thanh', icon: '♪' },
  subtitle: { name: 'Phụ đề', icon: '▣' },
};

export function clampZoom(value: number): number {
  return Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, Math.round(value)));
}

/** Ruler label step (seconds): the smallest step that keeps labels at least ~70 px apart. */
export function rulerStepSec(pxPerSec: number): number {
  return STEPS_SEC.find((step) => step * pxPerSec >= 70) ?? STEPS_SEC[STEPS_SEC.length - 1] ?? 600;
}

function fmtTick(sec: number, step: number): string {
  const whole = Math.floor(sec);
  const base = `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
  return step < 1 ? `${base}.${sec % 1 ? '5' : '0'}` : base;
}

function itemLabel(item: TimelineItem, titles: ReadonlyMap<string, string>): string {
  if (item.kind === 'video') return titles.get(item.sceneId) ?? 'Clip';
  if (item.kind === 'audio') return 'Âm thanh';
  if (item.kind === 'sticker') return item.emoji ?? 'Sticker';
  if (item.kind === 'character') return item.name;
  return item.text;
}

/** Allowed trim delta range (timeline ms) so the edit stays inside the source and above MIN_ITEM_MS. */
function trimBounds(item: TimelineItem, edge: 'start' | 'end'): [number, number] {
  const dur = itemDurationMs(item);
  const shrink = dur - MIN_ITEM_MS;
  const speed = item.kind === 'video' ? item.speed : 1;
  if (edge === 'start') {
    if (item.kind === 'video' || item.kind === 'audio') return [Math.ceil(-item.inMs / speed), shrink];
    return [-item.startMs, shrink];
  }
  if (item.kind === 'video' || item.kind === 'audio')
    return [-shrink, Math.floor((item.sourceDurationMs - item.outMs) / speed)];
  return [-shrink, Number.POSITIVE_INFINITY];
}

/** Trim already applied (timeline ms) of `now` compared to the item at drag start. */
function appliedTrim(orig: TimelineItem, now: TimelineItem, edge: 'start' | 'end'): number {
  if (orig.kind === 'video' && now.kind === 'video')
    return edge === 'start' ? (now.inMs - orig.inMs) / orig.speed : (now.outMs - orig.outMs) / orig.speed;
  if (orig.kind === 'audio' && now.kind === 'audio')
    return edge === 'start' ? now.inMs - orig.inMs : now.outMs - orig.outMs;
  return edge === 'start' ? itemRangeStart(now) - itemRangeStart(orig) : itemDurationMs(now) - itemDurationMs(orig);
}

function itemRangeStart(item: TimelineItem): number {
  return item.kind === 'video' ? 0 : item.startMs;
}

type Gesture =
  | {
      mode: 'move';
      id: string;
      kind: TimelineItem['kind'];
      startX: number;
      origStartMs: number;
      fromIdx: number;
      moved: boolean;
    }
  | { mode: 'trim'; id: string; edge: 'start' | 'end'; startX: number; orig: TimelineItem; moved: boolean };

interface TimelineProps {
  timeline: TimelineModel;
  scenes: SceneClip[];
  durationSeconds: number;
  selectedId: string | null;
  playheadMs: number;
  pxPerSec: number;
  canUndo: boolean;
  canRedo: boolean;
  canSplit: boolean;
  canRemove: boolean;
  dispatch: Dispatch<EditorAction>;
  /** Move the playhead while scrubbing (also pauses playback). */
  onScrub: (ms: number) => void;
  onPxPerSecChange: (pxPerSec: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSplit: () => void;
  onRemove: () => void;
}

export function Timeline(props: TimelineProps) {
  const { timeline, scenes, durationSeconds, selectedId, playheadMs, pxPerSec, dispatch } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const laneOriginRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const scrubbing = useRef(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [videoDrag, setVideoDrag] = useState<{ id: string; dx: number; toIdx: number } | null>(null);

  const titles = useMemo(() => new Map(scenes.map((scene) => [scene.id, scene.title])), [scenes]);
  const clips = useMemo(() => layoutVideoTrack(timeline), [timeline]);
  const contentMs = Math.max(totalDurationMs(timeline), durationSeconds * 1000) + 2000;
  const contentPx = Math.ceil((contentMs * pxPerSec) / 1000);
  const msToPx = (ms: number) => (ms * pxPerSec) / 1000;
  const pxToMs = (px: number) => (px * 1000) / pxPerSec;

  // Cmd/Ctrl + wheel zoom needs a non-passive listener to cancel the page zoom.
  const zoomRef = useRef({ pxPerSec, onChange: props.onPxPerSecChange });
  zoomRef.current = { pxPerSec, onChange: props.onPxPerSecChange };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const { pxPerSec: current, onChange } = zoomRef.current;
      onChange(clampZoom(current * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Keep the playhead visible while it moves (playback, seek).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || scrubbing.current) return;
    const horizontal = GUTTER_PX + msToPx(playheadMs);
    if (horizontal > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = horizontal - el.clientWidth + 80;
    else if (horizontal < el.scrollLeft + GUTTER_PX) el.scrollLeft = Math.max(0, horizontal - GUTTER_PX - 40);
  }, [playheadMs, pxPerSec]);

  function laneMs(clientX: number): number {
    const rect = laneOriginRef.current?.getBoundingClientRect();
    return rect ? Math.max(0, pxToMs(clientX - rect.left)) : 0;
  }

  function scrubDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubbing.current = true;
    props.onScrub(laneMs(event.clientX));
  }
  function scrubMove(event: ReactPointerEvent<HTMLElement>) {
    if (scrubbing.current) props.onScrub(laneMs(event.clientX));
  }
  function scrubUp() {
    scrubbing.current = false;
  }

  function startGesture(event: ReactPointerEvent<HTMLElement>, next: Gesture) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dispatch({ type: 'select', id: next.id });
    dispatch({ type: 'beginGesture' });
    gesture.current = next;
  }

  function onItemDown(event: ReactPointerEvent<HTMLElement>, item: TimelineItem) {
    const fromIdx = clips.findIndex((clip) => clip.item.id === item.id);
    startGesture(event, {
      mode: 'move',
      id: item.id,
      kind: item.kind,
      startX: event.clientX,
      origStartMs: itemRange(timeline, item).startMs,
      fromIdx,
      moved: false,
    });
  }
  function onEdgeDown(event: ReactPointerEvent<HTMLElement>, item: TimelineItem, edge: 'start' | 'end') {
    startGesture(event, { mode: 'trim', id: item.id, edge, startX: event.clientX, orig: item, moved: false });
  }

  function trimGesture(group: Extract<Gesture, { mode: 'trim' }>, dx: number) {
    const now = findItem(timeline, group.id);
    if (!now) return;
    const [lo, hi] = trimBounds(group.orig, group.edge);
    const snapped = Math.round(pxToMs(dx) / SNAP_MS) * SNAP_MS;
    const desired = Math.min(hi, Math.max(lo, snapped));
    const diff = desired - appliedTrim(group.orig, now, group.edge);
    if (Math.abs(diff) >= 1)
      dispatch({ type: group.edge === 'start' ? 'trimStart' : 'trimEnd', id: group.id, deltaMs: diff });
  }

  function onGestureMove(event: ReactPointerEvent<HTMLElement>) {
    const group = gesture.current;
    if (!group) return;
    const dx = event.clientX - group.startX;
    if (!group.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
    group.moved = true;
    if (group.mode === 'trim') {
      trimGesture(group, dx);
      return;
    }
    if (group.kind === 'video') {
      const dragged = clips[group.fromIdx];
      if (!dragged) return;
      const center = dragged.startMs + (dragged.endMs - dragged.startMs) / 2 + pxToMs(dx);
      const toIdx = clips.filter(
        (clip, index) => index !== group.fromIdx && clip.startMs + (clip.endMs - clip.startMs) / 2 < center,
      ).length;
      setVideoDrag({ id: group.id, dx, toIdx });
      return;
    }
    dispatch({ type: 'moveItem', id: group.id, startMs: Math.max(0, group.origStartMs + pxToMs(dx)) });
  }

  function onGestureEnd() {
    const group = gesture.current;
    if (!group) return;
    gesture.current = null;
    if (group.mode === 'move' && group.kind === 'video' && videoDrag && videoDrag.toIdx !== group.fromIdx) {
      dispatch({ type: 'moveVideo', fromIdx: group.fromIdx, toIdx: videoDrag.toIdx });
    }
    setVideoDrag(null);
    dispatch({ type: 'endGesture' });
  }

  function insertLineMs(): number | null {
    if (!videoDrag) return null;
    const from = clips.findIndex((clip) => clip.item.id === videoDrag.id);
    if (from < 0 || videoDrag.toIdx === from) return null;
    const others = clips.filter((_clip, index) => index !== from);
    const before = others[videoDrag.toIdx];
    return before ? before.startMs : (others[others.length - 1]?.endMs ?? 0);
  }
  const lineMs = insertLineMs();

  const step = rulerStepSec(pxPerSec);
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let sec = 0; sec * 1000 <= contentMs; sec += step) out.push(sec);
    return out;
  }, [contentMs, step]);

  function renderItem(item: TimelineItem) {
    const range = itemRange(timeline, item);
    const dragging = videoDrag?.id === item.id;
    const selected = item.id === selectedId;
    const handleColor = selected ? 'bg-[rgba(26,98,232,.35)]' : 'bg-transparent';
    const style = {
      left: msToPx(range.startMs),
      width: Math.max(4, msToPx(range.endMs - range.startMs)),
      ...(dragging ? { transform: `translateX(${videoDrag.dx}px)`, zIndex: 3, opacity: 0.8 } : {}),
    };
    const label = itemLabel(item, titles);
    return (
      <div
        key={item.id}
        className={`absolute inset-y-1 box-border flex touch-none items-center overflow-hidden rounded-md border text-xs font-semibold select-none ${ITEM_TONE[item.kind] ?? ITEM_TONE.video}${selected ? ' z-2 border-(--blue) shadow-[0_0_0_2px_var(--blue)]' : ''}${dragging ? ' cursor-grabbing' : ' cursor-grab'}`}
        style={style}
        title={label}
        aria-label={`${label}${selected ? ' (đang chọn)' : ''}`}
        onPointerDown={(event) => onItemDown(event, item)}
        onPointerMove={onGestureMove}
        onPointerUp={onGestureEnd}
        onPointerCancel={onGestureEnd}
      >
        <span
          className={handle + ' left-0 ' + handleColor}
          style={{ width: TRIM_HANDLE_PX }}
          aria-hidden="true"
          onPointerDown={(event) => onEdgeDown(event, item, 'start')}
        />
        <span className="pointer-events-none min-w-0 flex-1 truncate px-2">{label}</span>
        <span
          className={handle + ' right-0 ' + handleColor}
          style={{ width: TRIM_HANDLE_PX }}
          aria-hidden="true"
          onPointerDown={(event) => onEdgeDown(event, item, 'end')}
        />
      </div>
    );
  }

  return (
    <section className="flex-none rounded-xl border border-(--line) bg-white" aria-label="Timeline video">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-(--line) px-3.5 py-2.5">
        <button
          type="button"
          className={tlTool + ' w-[42px] justify-center border-(--blue-line) bg-(--blue-soft) p-0 text-(--blue)'}
          aria-label="Chọn"
          aria-pressed="true"
        >
          ➤
        </button>
        <button type="button" className={tlTool + ' bg-white px-3.5'} disabled>
          <span aria-hidden="true">T</span> Văn bản
        </button>
        <button type="button" className={tlTool + ' bg-white px-3.5'} disabled>
          <span aria-hidden="true">♪</span> Âm thanh
        </button>
        <button type="button" className={tlTool + ' bg-white px-3.5'} disabled>
          <span aria-hidden="true">▣</span> Phụ đề
        </button>
        <button type="button" className={tlTool + ' bg-white px-3.5'} disabled>
          <span aria-hidden="true">☺</span> Sticker
        </button>
        <button
          type="button"
          className={tlTool + ' bg-white px-3.5'}
          onClick={() => dispatch({ type: 'addItem', trackKind: 'character', item: createCharacterItem(playheadMs) })}
          title="Thêm nhân vật 3D tại playhead"
        >
          <span aria-hidden="true">◉</span> Nhân vật 3D
        </button>
        <div className="ml-auto flex flex-none flex-wrap items-center gap-2">
          <button
            className={toolBtn + narrowIcon}
            type="button"
            disabled={!props.canUndo}
            onClick={props.onUndo}
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
          >
            <Icon name="undo" />
            <span className="@max-[860px]:hidden"> Undo</span>
          </button>
          <button
            className={toolBtn + narrowIcon}
            type="button"
            disabled={!props.canRedo}
            onClick={props.onRedo}
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
          >
            <Icon name="redo" />
            <span className="@max-[860px]:hidden"> Redo</span>
          </button>
          <button
            className={toolBtn + narrowIcon}
            type="button"
            disabled={!props.canSplit}
            onClick={props.onSplit}
            title="Tách clip tại playhead (Ctrl/Cmd+B)"
            aria-label="Tách clip"
          >
            <Icon name="scissors" />
            <span className="@max-[860px]:hidden"> Tách</span>
          </button>
          <button
            className={
              toolBtn + ' @max-[860px]:w-[52px] @max-[860px]:justify-center @max-[860px]:gap-0.5 @max-[860px]:p-0'
            }
            type="button"
            disabled={!props.canRemove}
            onClick={props.onRemove}
            title="Xóa (Delete)"
            aria-label="Xóa"
          >
            <Icon name="trash" />
            <span className="@max-[860px]:hidden"> Xóa</span>
          </button>
          <div className="relative">
            <button
              className={
                toolBtn +
                ' @max-[860px]:w-[52px] @max-[860px]:justify-center @max-[860px]:gap-0.5 @max-[860px]:p-0 @max-[860px]:[&_svg:last-child]:size-3.5'
              }
              type="button"
              onClick={() => setZoomOpen((open) => !open)}
              aria-expanded={zoomOpen}
              aria-haspopup="true"
              title="Thu phóng"
              aria-label="Thu phóng"
            >
              <Icon name="zoom" />
              <span className="@max-[860px]:hidden">Thu phóng</span>
              <Icon name="chevron" />
            </button>
            {zoomOpen ? (
              <div
                className="absolute top-[calc(100%+6px)] right-0 z-20 flex items-center gap-2 rounded-lg border border-(--line) bg-white px-2.5 py-2 text-xs whitespace-nowrap shadow-(--shadow) [&>button]:size-[26px] [&>button]:cursor-pointer [&>button]:rounded-md [&>button]:border [&>button]:border-(--line) [&>button]:bg-white [&>input]:w-[120px]"
                role="group"
                aria-label="Thu phóng timeline"
              >
                <button
                  type="button"
                  aria-label="Thu nhỏ"
                  onClick={() => props.onPxPerSecChange(clampZoom(pxPerSec / 1.5))}
                >
                  −
                </button>
                <input
                  type="range"
                  min={MIN_PX_PER_SEC}
                  max={MAX_PX_PER_SEC}
                  value={pxPerSec}
                  aria-label="Pixel mỗi giây"
                  onChange={(event) => props.onPxPerSecChange(clampZoom(Number(event.target.value)))}
                />
                <button
                  type="button"
                  aria-label="Phóng to"
                  onClick={() => props.onPxPerSecChange(clampZoom(pxPerSec * 1.5))}
                >
                  +
                </button>
                <span>{pxPerSec} px/s</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <div className="pt-1.5 pb-2.5">
        <div className="max-w-full overflow-x-auto overflow-y-hidden" ref={scrollRef}>
          <div className="relative min-w-full" style={{ width: GUTTER_PX + contentPx }}>
            <div className="flex items-stretch">
              <span className={gutter} style={{ width: GUTTER_PX }} />
              <div
                className="relative h-[22px] flex-none cursor-ew-resize touch-none border-b border-(--line) select-none"
                ref={laneOriginRef}
                style={{ width: contentPx }}
                onPointerDown={scrubDown}
                onPointerMove={scrubMove}
                onPointerUp={scrubUp}
                onPointerCancel={scrubUp}
                aria-label="Thước thời gian"
              >
                {ticks.map((sec) => (
                  <span
                    key={sec}
                    className="pointer-events-none absolute top-0 h-full border-l border-[#c9cfda] pl-1 text-[10px] leading-5 whitespace-nowrap text-[#5d6575]"
                    style={{ left: msToPx(sec * 1000) }}
                  >
                    {fmtTick(sec, step)}
                  </span>
                ))}
              </div>
            </div>
            {TRACK_ORDER.map((kind) => {
              const track = timeline.tracks.find((entry) => entry.kind === kind);
              const meta = TRACK_META[kind];
              const items = track?.items ?? [];
              return (
                <div className="mt-1 flex min-h-11 items-stretch" key={kind}>
                  <div
                    className={gutter + ' flex items-center gap-[9px] text-sm text-(--ink)'}
                    style={{ width: GUTTER_PX }}
                  >
                    <span aria-hidden="true">{meta.icon}</span>
                    {meta.name}
                  </div>
                  <div
                    className="relative block min-h-11 flex-none border-x-0 border-t-0 border-b border-dashed border-[#e3e6ec] bg-[#fafbfd] [&>em]:pointer-events-none [&>em]:absolute [&>em]:top-1/2 [&>em]:left-2.5 [&>em]:-translate-y-1/2 [&>em]:text-xs [&>em]:text-[#9aa1af] [&>em]:not-italic"
                    style={{ width: contentPx }}
                    onPointerDown={(event) => {
                      if (event.target === event.currentTarget) dispatch({ type: 'select', id: null });
                    }}
                  >
                    {items.length === 0 && kind === 'video' ? (
                      <em>Chưa có clip. Nhập media ở khung bên trái để bắt đầu.</em>
                    ) : null}
                    {items.map(renderItem)}
                    {kind === 'video' && lineMs !== null ? (
                      <span
                        className="pointer-events-none absolute inset-y-0 z-4 -ml-px w-0.5 bg-(--blue)"
                        style={{ left: msToPx(lineMs) }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
            <div
              className="pointer-events-none absolute inset-y-0 z-6 w-0 before:absolute before:inset-y-0 before:-left-px before:w-0.5 before:bg-[#e5484d] before:content-['']"
              style={{ left: GUTTER_PX + msToPx(playheadMs) }}
              aria-hidden="true"
            >
              <span
                className="pointer-events-auto absolute top-0 -left-[7px] size-3.5 cursor-ew-resize touch-none rounded-[3px_3px_7px_7px] bg-[#e5484d]"
                onPointerDown={scrubDown}
                onPointerMove={scrubMove}
                onPointerUp={scrubUp}
                onPointerCancel={scrubUp}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
