import { useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/Icon";
import type { SceneClip } from "@/project";
import { itemRange, layoutVideoTrack, totalDurationMs } from "@/features/editor/composition.ts";
import { MIN_ITEM_MS, TRACK_ORDER, itemDurationMs, type Timeline as TimelineModel, type TimelineItem, type TrackKind } from "@/features/editor/timelineModel.ts";
import { SNAP_MS, findItem, type EditorAction } from "@/features/editor/timelineState.ts";

export const MIN_PX_PER_SEC = 10;
export const MAX_PX_PER_SEC = 400;
const GUTTER_PX = 132;
const TRIM_HANDLE_PX = 6;
const DRAG_THRESHOLD_PX = 3;
const STEPS_SEC = [0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600];
const TRACK_META: Record<TrackKind, { name: string; icon: string }> = {
  text: { name: "Văn bản", icon: "T" },
  video: { name: "Video", icon: "▣" },
  sticker: { name: "Sticker", icon: "☺" },
  audio: { name: "Âm thanh", icon: "♪" },
  subtitle: { name: "Phụ đề", icon: "▣" },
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
  const base = `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
  return step < 1 ? `${base}.${sec % 1 ? "5" : "0"}` : base;
}

function itemLabel(item: TimelineItem, titles: ReadonlyMap<string, string>): string {
  switch (item.kind) {
    case "video": return titles.get(item.sceneId) ?? "Clip";
    case "text": case "subtitle": return item.text;
    case "audio": return "Âm thanh";
    case "sticker": return item.emoji ?? "Sticker";
  }
}

/** Allowed trim delta range (timeline ms) so the edit stays inside the source and above MIN_ITEM_MS. */
function trimBounds(item: TimelineItem, edge: "start" | "end"): [number, number] {
  const dur = itemDurationMs(item);
  const shrink = dur - MIN_ITEM_MS;
  const speed = item.kind === "video" ? item.speed : 1;
  if (edge === "start") {
    if (item.kind === "video" || item.kind === "audio") return [Math.ceil(-item.inMs / speed), shrink];
    return [-item.startMs, shrink];
  }
  if (item.kind === "video" || item.kind === "audio") return [-shrink, Math.floor((item.sourceDurationMs - item.outMs) / speed)];
  return [-shrink, Number.POSITIVE_INFINITY];
}

/** Trim already applied (timeline ms) of `now` compared to the item at drag start. */
function appliedTrim(orig: TimelineItem, now: TimelineItem, edge: "start" | "end"): number {
  if (orig.kind === "video" && now.kind === "video") return edge === "start" ? (now.inMs - orig.inMs) / orig.speed : (now.outMs - orig.outMs) / orig.speed;
  if (orig.kind === "audio" && now.kind === "audio") return edge === "start" ? now.inMs - orig.inMs : now.outMs - orig.outMs;
  return edge === "start" ? itemRangeStart(now) - itemRangeStart(orig) : itemDurationMs(now) - itemDurationMs(orig);
}

function itemRangeStart(item: TimelineItem): number {
  return item.kind === "video" ? 0 : item.startMs;
}

type Gesture =
  | { mode: "move"; id: string; kind: TimelineItem["kind"]; startX: number; origStartMs: number; fromIdx: number; moved: boolean }
  | { mode: "trim"; id: string; edge: "start" | "end"; startX: number; orig: TimelineItem; moved: boolean };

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

  const titles = useMemo(() => new Map(scenes.map(scene => [scene.id, scene.title])), [scenes]);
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
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Keep the playhead visible while it moves (playback, seek).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || scrubbing.current) return;
    const x = GUTTER_PX + msToPx(playheadMs);
    if (x > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = x - el.clientWidth + 80;
    else if (x < el.scrollLeft + GUTTER_PX) el.scrollLeft = Math.max(0, x - GUTTER_PX - 40);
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
  function scrubUp() { scrubbing.current = false; }

  function startGesture(event: ReactPointerEvent<HTMLElement>, next: Gesture) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dispatch({ type: "select", id: next.id });
    dispatch({ type: "beginGesture" });
    gesture.current = next;
  }

  function onItemDown(event: ReactPointerEvent<HTMLElement>, item: TimelineItem) {
    const fromIdx = clips.findIndex((clip) => clip.item.id === item.id);
    startGesture(event, { mode: "move", id: item.id, kind: item.kind, startX: event.clientX, origStartMs: itemRange(timeline, item).startMs, fromIdx, moved: false });
  }
  function onEdgeDown(event: ReactPointerEvent<HTMLElement>, item: TimelineItem, edge: "start" | "end") {
    startGesture(event, { mode: "trim", id: item.id, edge, startX: event.clientX, orig: item, moved: false });
  }

  function onGestureMove(event: ReactPointerEvent<HTMLElement>) {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.startX;
    if (!g.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
    g.moved = true;
    if (g.mode === "trim") {
      const now = findItem(timeline, g.id);
      if (!now) return;
      const [lo, hi] = trimBounds(g.orig, g.edge);
      const snapped = Math.round(pxToMs(dx) / SNAP_MS) * SNAP_MS;
      const desired = Math.min(hi, Math.max(lo, snapped));
      const diff = desired - appliedTrim(g.orig, now, g.edge);
      if (Math.abs(diff) >= 1) dispatch({ type: g.edge === "start" ? "trimStart" : "trimEnd", id: g.id, deltaMs: diff });
      return;
    }
    if (g.kind === "video") {
      const dragged = clips[g.fromIdx];
      if (!dragged) return;
      const center = dragged.startMs + (dragged.endMs - dragged.startMs) / 2 + pxToMs(dx);
      const toIdx = clips.filter((clip, index) => index !== g.fromIdx && clip.startMs + (clip.endMs - clip.startMs) / 2 < center).length;
      setVideoDrag({ id: g.id, dx, toIdx });
      return;
    }
    dispatch({ type: "moveItem", id: g.id, startMs: Math.max(0, g.origStartMs + pxToMs(dx)) });
  }

  function onGestureEnd() {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    if (g.mode === "move" && g.kind === "video" && videoDrag && videoDrag.toIdx !== g.fromIdx) {
      dispatch({ type: "moveVideo", fromIdx: g.fromIdx, toIdx: videoDrag.toIdx });
    }
    setVideoDrag(null);
    dispatch({ type: "endGesture" });
  }

  function insertLineMs(): number | null {
    if (!videoDrag) return null;
    const from = clips.findIndex((clip) => clip.item.id === videoDrag.id);
    if (from < 0 || videoDrag.toIdx === from) return null;
    const others = clips.filter((_, index) => index !== from);
    const before = others[videoDrag.toIdx];
    return before ? before.startMs : others[others.length - 1]?.endMs ?? 0;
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
    const style = {
      left: msToPx(range.startMs),
      width: Math.max(4, msToPx(range.endMs - range.startMs)),
      ...(dragging ? { transform: `translateX(${videoDrag.dx}px)`, zIndex: 3, opacity: 0.8 } : {}),
    };
    const label = itemLabel(item, titles);
    return <div key={item.id} className={`tl-item tl-item-${item.kind}${selected ? " selected" : ""}${dragging ? " dragging" : ""}`} style={style} title={label} aria-label={`${label}${selected ? " (đang chọn)" : ""}`}
      onPointerDown={(event) => onItemDown(event, item)} onPointerMove={onGestureMove} onPointerUp={onGestureEnd} onPointerCancel={onGestureEnd}>
      <span className="tl-item-handle start" style={{ width: TRIM_HANDLE_PX }} aria-hidden="true" onPointerDown={(event) => onEdgeDown(event, item, "start")} />
      <span className="tl-item-label">{label}</span>
      <span className="tl-item-handle end" style={{ width: TRIM_HANDLE_PX }} aria-hidden="true" onPointerDown={(event) => onEdgeDown(event, item, "end")} />
    </div>;
  }

  return <section className="timeline-placeholder" aria-label="Timeline video">
    <div className="timeline-toolbar">
      <button type="button" className="tl-tool active" aria-label="Chọn" aria-pressed="true">➤</button>
      <button type="button" className="tl-tool" disabled><span aria-hidden="true">T</span> Văn bản</button>
      <button type="button" className="tl-tool" disabled><span aria-hidden="true">♪</span> Âm thanh</button>
      <button type="button" className="tl-tool" disabled><span aria-hidden="true">▣</span> Phụ đề</button>
      <button type="button" className="tl-tool" disabled><span aria-hidden="true">☺</span> Sticker</button>
      <div className="topbar-actions timeline-actions">
        <button className="tool-button" type="button" disabled={!props.canUndo} onClick={props.onUndo} title="Undo (Ctrl/Cmd+Z)" aria-label="Undo"><Icon name="undo" /><span className="btn-label"> Undo</span></button>
        <button className="tool-button" type="button" disabled={!props.canRedo} onClick={props.onRedo} title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo"><Icon name="redo" /><span className="btn-label"> Redo</span></button>
        <button className="tool-button" type="button" disabled={!props.canSplit} onClick={props.onSplit} title="Tách clip tại playhead (Ctrl/Cmd+B)" aria-label="Tách clip"><Icon name="scissors" /><span className="btn-label"> Tách</span></button>
        <button className="tool-button" type="button" disabled={!props.canRemove} onClick={props.onRemove} title="Xóa (Delete)" aria-label="Xóa"><Icon name="trash" /><span className="btn-label"> Xóa</span></button>
        <div className="tl-zoom-wrap">
          <button className="tool-button" type="button" onClick={() => setZoomOpen((open) => !open)} aria-expanded={zoomOpen} aria-haspopup="true" title="Thu phóng" aria-label="Thu phóng"><Icon name="zoom" /><span className="btn-label">Thu phóng</span><Icon name="chevron" /></button>
          {zoomOpen ? <div className="tl-zoom-menu" role="group" aria-label="Thu phóng timeline">
            <button type="button" aria-label="Thu nhỏ" onClick={() => props.onPxPerSecChange(clampZoom(pxPerSec / 1.5))}>−</button>
            <input type="range" min={MIN_PX_PER_SEC} max={MAX_PX_PER_SEC} value={pxPerSec} aria-label="Pixel mỗi giây" onChange={(event) => props.onPxPerSecChange(clampZoom(Number(event.target.value)))} />
            <button type="button" aria-label="Phóng to" onClick={() => props.onPxPerSecChange(clampZoom(pxPerSec * 1.5))}>+</button>
            <span>{pxPerSec} px/s</span>
          </div> : null}
        </div>
      </div>
    </div>
    <div className="timeline-grid">
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-content" style={{ width: GUTTER_PX + contentPx }}>
          <div className="tl-ruler-row">
            <span className="tl-gutter" style={{ width: GUTTER_PX }} />
            <div className="tl-ruler" ref={laneOriginRef} style={{ width: contentPx }} onPointerDown={scrubDown} onPointerMove={scrubMove} onPointerUp={scrubUp} onPointerCancel={scrubUp} aria-label="Thước thời gian">
              {ticks.map((sec) => <span key={sec} className="tl-tick" style={{ left: msToPx(sec * 1000) }}>{fmtTick(sec, step)}</span>)}
            </div>
          </div>
          {TRACK_ORDER.map((kind) => {
            const track = timeline.tracks.find((entry) => entry.kind === kind);
            const meta = TRACK_META[kind];
            const items = track?.items ?? [];
            return <div className="timeline-track" key={kind}>
              <div className="track-label" style={{ width: GUTTER_PX }}><span aria-hidden="true">{meta.icon}</span>{meta.name}</div>
              <div className="tl-lane" style={{ width: contentPx }} onPointerDown={(event) => { if (event.target === event.currentTarget) dispatch({ type: "select", id: null }); }}>
                {items.length === 0 && kind === "video" ? <em>Chưa có clip</em> : null}
                {items.map(renderItem)}
                {kind === "video" && lineMs !== null ? <span className="tl-insert-line" style={{ left: msToPx(lineMs) }} aria-hidden="true" /> : null}
              </div>
            </div>;
          })}
          <div className="tl-playhead" style={{ left: GUTTER_PX + msToPx(playheadMs) }} aria-hidden="true">
            <span className="tl-playhead-handle" onPointerDown={scrubDown} onPointerMove={scrubMove} onPointerUp={scrubUp} onPointerCancel={scrubUp} />
          </div>
        </div>
      </div>
    </div>
  </section>;
}
