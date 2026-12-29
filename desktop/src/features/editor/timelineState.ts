import { itemRange, layoutVideoTrack, sourceTimeAt } from '@/features/editor/composition.ts';
import type {
  AudioItem,
  SubtitleItem,
  Timeline,
  TimelineItem,
  TrackKind,
  TransitionId,
  VideoItem,
} from '@/features/editor/timelineModel.ts';
import { createSubtitleItem, itemDurationMs, MIN_ITEM_MS, newId } from '@/features/editor/timelineModel.ts';
import { validateAudio } from '../../../../packages/editor-adapter/src/overlays.ts';

export const SNAP_MS = 100;
export const HISTORY_LIMIT = 100;
export const TRANSITION_MIN_MS = 200;
export const TRANSITION_MAX_MS = 2000;

export interface EditorState {
  timeline: Timeline;
  selectedId: string | null;
  past: Timeline[];
  future: Timeline[];
  /** Set between beginGesture and endGesture; `pushed` records whether the base snapshot is already in `past`. */
  gesture: { base: Timeline; pushed: boolean } | null;
}

type PatchOf<T> = T extends TimelineItem ? Partial<Omit<T, 'id' | 'kind'>> : never;
export type ItemPatch = PatchOf<TimelineItem>;

type ActionFields = {
  select: { id: string | null };
  moveVideo: { fromIdx: number; toIdx: number };
  moveItem: { id: string; startMs: number };
  trimStart: { id: string; deltaMs: number };
  trimEnd: { id: string; deltaMs: number };
  split: { id: string; playheadMs: number };
  remove: { id: string };
  updateItem: { id: string; patch: ItemPatch };
  addItem: { trackKind: TrackKind; item: TimelineItem };
  addSubtitles: { cues: { startMs: number; endMs: number; text: string }[] };
  setTransition: { id: string; transition: { type: TransitionId; durationMs: number } | null };
  undo: Record<never, never>;
  redo: Record<never, never>;
  beginGesture: Record<never, never>;
  endGesture: Record<never, never>;
  replace: { timeline: Timeline };
};
export type EditorAction<K extends keyof ActionFields = keyof ActionFields> = {
  [T in K]: { type: T } & ActionFields[T];
}[K];

function trimEdge(state: EditorState, action: EditorAction<'trimStart' | 'trimEnd'>) {
  const { timeline } = state;
  const item = findItem(timeline, action.id);
  if (!item) return state;
  const trimmed = trimItem(item, action.type === 'trimStart' ? 'start' : 'end', action.deltaMs);
  if (!trimmed || !validItem(trimmed)) return state;
  return commit(state, withValidTransitions(replaceItem(timeline, item.id, [trimmed])));
}

export function createEditorState(timeline: Timeline): EditorState {
  return { timeline, selectedId: null, past: [], future: [], gesture: null };
}

export function findItem(timeline: Timeline, id: string): TimelineItem | null {
  for (const track of timeline.tracks) {
    const found = track.items.find((item) => item.id === id);
    if (found) return found;
  }
  return null;
}

function mapItems(timeline: Timeline, change: (kind: TrackKind, items: TimelineItem[]) => TimelineItem[]): Timeline {
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => ({ ...track, items: change(track.kind, track.items) })),
  };
}

function replaceItem(timeline: Timeline, id: string, next: TimelineItem[]): Timeline {
  return mapItems(timeline, (_kind, items) => {
    const index = items.findIndex((item) => item.id === id);
    return index < 0 ? items : [...items.slice(0, index), ...next, ...items.slice(index + 1)];
  });
}

function validTransitionAt(clips: VideoItem[], index: number): boolean {
  const item = clips[index];
  const transition = item?.transitionIn;
  if (!item || !transition) return true;
  const prev = clips[index - 1];
  if (!prev) return false;
  const { durationMs } = transition;
  if (!Number.isFinite(durationMs) || durationMs < TRANSITION_MIN_MS || durationMs > TRANSITION_MAX_MS) return false;
  return durationMs <= Math.min(itemDurationMs(prev), itemDurationMs(item)) / 2;
}

function videoItems(timeline: Timeline): VideoItem[] {
  return layoutVideoTrack(timeline).map((clip) => clip.item);
}

function transitionsValid(timeline: Timeline): boolean {
  const clips = videoItems(timeline);
  return clips.every((_clip, index) => validTransitionAt(clips, index));
}

/** Drop transitions that no longer sit between two valid neighbours (after reorder/remove/split). */
function dropInvalidTransitions(timeline: Timeline): Timeline {
  let current = timeline;
  const clips = videoItems(timeline);
  clips.forEach((clip, index) => {
    if (clip.transitionIn && !validTransitionAt(clips, index)) {
      const { transitionIn: _dropped, ...rest } = clip;
      clips[index] = rest;
      current = replaceItem(current, clip.id, [rest]);
    }
  });
  return current;
}

function audioIssues(item: VideoItem | AudioItem): string[] {
  return validateAudio({
    startMs: 0,
    endMs: itemDurationMs(item),
    volumePct: item.volumePct,
    muted: item.muted,
    fadeInMs: item.fadeInMs,
    fadeOutMs: item.fadeOutMs,
  });
}

function validItem(item: TimelineItem): boolean {
  if (itemDurationMs(item) < MIN_ITEM_MS) return false;
  switch (item.kind) {
    case 'video':
      return (
        Number.isFinite(item.speed) &&
        item.speed > 0 &&
        item.inMs >= 0 &&
        item.inMs < item.outMs &&
        item.outMs <= item.sourceDurationMs &&
        audioIssues(item).length === 0
      );
    case 'audio':
      return (
        item.startMs >= 0 &&
        item.inMs >= 0 &&
        item.inMs < item.outMs &&
        item.outMs <= item.sourceDurationMs &&
        audioIssues(item).length === 0
      );
    default:
      return item.startMs >= 0 && Number.isFinite(item.startMs);
  }
}

function snap(ms: number): number {
  return Math.round(ms / SNAP_MS) * SNAP_MS;
}

function shiftStart(item: TimelineItem, startMs: number): TimelineItem {
  if (item.kind === 'video') return item;
  if (item.kind === 'subtitle') return { ...item, startMs, endMs: startMs + (item.endMs - item.startMs) };
  return { ...item, startMs };
}

function trimItem(item: TimelineItem, edge: 'start' | 'end', deltaMs: number): TimelineItem | null {
  if (!Number.isFinite(deltaMs)) return null;
  const delta = Math.round(deltaMs);
  if (item.kind === 'audio' || item.kind === 'video') return trimMedia(item, edge, delta);
  if (item.kind === 'subtitle')
    return edge === 'start' ? { ...item, startMs: item.startMs + delta } : { ...item, endMs: item.endMs + delta };
  return edge === 'start'
    ? { ...item, startMs: item.startMs + delta, durationMs: item.durationMs - delta }
    : { ...item, durationMs: item.durationMs + delta };
}

function trimMedia(item: AudioItem | VideoItem, edge: 'start' | 'end', delta: number): AudioItem | VideoItem {
  if (item.kind === 'video') {
    const source = Math.round(delta * item.speed);
    return edge === 'start' ? { ...item, inMs: item.inMs + source } : { ...item, outMs: item.outMs + source };
  }
  return edge === 'start'
    ? { ...item, inMs: item.inMs + delta, startMs: item.startMs + delta }
    : { ...item, outMs: item.outMs + delta };
}

function splitItem(timeline: Timeline, item: TimelineItem, playheadMs: number): [TimelineItem, TimelineItem] | null {
  const { startMs, endMs } = itemRange(timeline, item);
  const offset = playheadMs - startMs;
  if (offset < MIN_ITEM_MS || endMs - playheadMs < MIN_ITEM_MS) return null;
  const second = { id: newId() };
  switch (item.kind) {
    case 'video': {
      const mid = sourceTimeAt(item, offset);
      const { transitionIn: _kept, ...base } = item;
      return [
        { ...item, outMs: mid, fadeOutMs: 0 },
        { ...base, ...second, inMs: mid, fadeInMs: 0 },
      ];
    }
    case 'audio': {
      const mid = sourceTimeAt(item, offset);
      return [
        { ...item, outMs: mid, fadeOutMs: 0 },
        { ...item, ...second, startMs: playheadMs, inMs: mid, fadeInMs: 0 },
      ];
    }
    case 'subtitle':
      return [
        { ...item, endMs: playheadMs },
        { ...item, ...second, startMs: playheadMs },
      ];
    default:
      return [
        { ...item, durationMs: offset },
        { ...item, ...second, startMs: playheadMs, durationMs: endMs - playheadMs },
      ];
  }
}

/** Apply a timeline change as one history step (or fold it into the open gesture). Null/equal = rejected. */
function commit(state: EditorState, next: Timeline | null): EditorState {
  if (!next || next === state.timeline) return state;
  const selectedId = state.selectedId && findItem(next, state.selectedId) ? state.selectedId : null;
  if (state.gesture) {
    const past = state.gesture.pushed ? state.past : [...state.past, state.gesture.base].slice(-HISTORY_LIMIT);
    return { ...state, timeline: next, selectedId, past, future: [], gesture: { ...state.gesture, pushed: true } };
  }
  return {
    ...state,
    timeline: next,
    selectedId,
    past: [...state.past, state.timeline].slice(-HISTORY_LIMIT),
    future: [],
  };
}

function withValidTransitions(timeline: Timeline): Timeline | null {
  return transitionsValid(timeline) ? timeline : null;
}

const actionHandlers: { [K in keyof ActionFields]: (state: EditorState, action: EditorAction<K>) => EditorState } = {
  select(state, action) {
    return action.id === state.selectedId ? state : { ...state, selectedId: action.id };
  },
  moveVideo(state, action) {
    const { timeline } = state;
    const clips = videoItems(timeline);
    const { fromIdx, toIdx } = action;
    const inRange = (index: number) => Number.isInteger(index) && index >= 0 && index < clips.length;
    if (!inRange(fromIdx) || !inRange(toIdx) || fromIdx === toIdx) return state;
    const order = [...clips];
    const [moved] = order.splice(fromIdx, 1);
    if (!moved) return state;
    order.splice(toIdx, 0, moved);
    const next = mapItems(timeline, (kind, items) => (kind === 'video' ? order : items));
    return commit(state, dropInvalidTransitions(next));
  },
  moveItem(state, action) {
    const { timeline } = state;
    const item = findItem(timeline, action.id);
    if (!item || item.kind === 'video' || !Number.isFinite(action.startMs)) return state;
    const startMs = Math.max(0, snap(action.startMs));
    if (startMs === item.startMs) return state;
    return commit(state, replaceItem(timeline, item.id, [shiftStart(item, startMs)]));
  },
  trimStart: trimEdge,
  trimEnd: trimEdge,
  split(state, action) {
    const { timeline } = state;
    const item = findItem(timeline, action.id);
    if (!item || !Number.isFinite(action.playheadMs)) return state;
    const parts = splitItem(timeline, item, Math.round(action.playheadMs));
    if (!parts || !parts.every(validItem)) return state;
    return commit(state, dropInvalidTransitions(replaceItem(timeline, item.id, parts)));
  },
  remove(state, action) {
    const { timeline } = state;
    if (!findItem(timeline, action.id)) return state;
    return commit(state, dropInvalidTransitions(replaceItem(timeline, action.id, [])));
  },
  updateItem(state, action) {
    const { timeline } = state;
    const item = findItem(timeline, action.id);
    if (!item) return state;
    const patch = action.patch;
    if (Object.keys(patch).some((key) => key === 'id' || key === 'kind' || !(key in item))) return state;
    const next = { ...item, ...patch } as TimelineItem;
    if (!validItem(next)) return state;
    return commit(state, withValidTransitions(replaceItem(timeline, item.id, [next])));
  },
  addItem(state, action) {
    const { timeline } = state;
    const { trackKind, item } = action;
    if (item.kind !== trackKind || !validItem(item) || findItem(timeline, item.id)) return state;
    // A project saved before this track existed has no such track yet.
    const base = timeline.tracks.some((track) => track.kind === trackKind)
      ? timeline
      : { ...timeline, tracks: [...timeline.tracks, { kind: trackKind, items: [] }] };
    const next = mapItems(base, (kind, items) => (kind === trackKind ? [...items, item] : items));
    return commit(state, next);
  },
  addSubtitles(state, action) {
    const { timeline } = state;
    const items: SubtitleItem[] = action.cues.map((cue) => createSubtitleItem(cue.startMs, cue.endMs, cue.text));
    if (!items.length || !items.every(validItem)) return state;
    return commit(
      state,
      mapItems(timeline, (kind, current) => (kind === 'subtitle' ? [...current, ...items] : current)),
    );
  },
  setTransition(state, action) {
    const { timeline } = state;
    const item = findItem(timeline, action.id);
    if (!item || item.kind !== 'video') return state;
    const { transitionIn: _old, ...rest } = item;
    const next: VideoItem = action.transition ? { ...rest, transitionIn: action.transition } : rest;
    return commit(state, withValidTransitions(replaceItem(timeline, item.id, [next])));
  },
  undo(state) {
    const { timeline } = state;
    if (state.gesture) return state;
    const previous = state.past[state.past.length - 1];
    if (!previous) return state;
    return {
      ...state,
      timeline: previous,
      past: state.past.slice(0, -1),
      future: [...state.future, timeline],
      selectedId: state.selectedId && findItem(previous, state.selectedId) ? state.selectedId : null,
    };
  },
  redo(state) {
    const { timeline } = state;
    if (state.gesture) return state;
    const following = state.future[state.future.length - 1];
    if (!following) return state;
    return {
      ...state,
      timeline: following,
      past: [...state.past, timeline].slice(-HISTORY_LIMIT),
      future: state.future.slice(0, -1),
      selectedId: state.selectedId && findItem(following, state.selectedId) ? state.selectedId : null,
    };
  },
  beginGesture(state) {
    const { timeline } = state;
    return state.gesture ? state : { ...state, gesture: { base: timeline, pushed: false } };
  },
  endGesture(state) {
    return state.gesture ? { ...state, gesture: null } : state;
  },
  replace(state, action) {
    const { timeline } = state;
    if (action.timeline === timeline) return state;
    const selectedId = state.selectedId && findItem(action.timeline, state.selectedId) ? state.selectedId : null;
    return { ...state, timeline: action.timeline, selectedId };
  },
};

export function reducer<K extends keyof ActionFields>(state: EditorState, action: EditorAction<K>): EditorState {
  return actionHandlers[action.type](state, action);
}
