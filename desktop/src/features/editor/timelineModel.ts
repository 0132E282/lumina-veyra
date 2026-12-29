import type { SceneClip, VideoProject } from '@/project.ts';

export type TrackKind = 'text' | 'video' | 'sticker' | 'character' | 'audio' | 'subtitle';
export type FilterId = string;
export type TransitionId = string;

export interface Transform {
  x: number;
  y: number;
  widthPct: number;
  heightPct: number;
  rotationDeg: number;
  opacityPct: number;
}

export interface VideoItem {
  id: string;
  kind: 'video';
  sceneId: string;
  inMs: number;
  outMs: number;
  sourceDurationMs: number;
  speed: number;
  transform: Transform;
  filter: FilterId;
  volumePct: number;
  muted: boolean;
  fadeInMs: number;
  fadeOutMs: number;
  transitionIn?: { type: TransitionId; durationMs: number };
}

export interface TextItem {
  id: string;
  kind: 'text';
  startMs: number;
  durationMs: number;
  text: string;
  fontFamily: string;
  fontSizePx: number;
  color: string;
  backgroundColor: string | null;
  transform: Transform;
}

export interface SubtitleItem {
  id: string;
  kind: 'subtitle';
  startMs: number;
  endMs: number;
  text: string;
}

export interface AudioItem {
  id: string;
  kind: 'audio';
  assetId: string;
  startMs: number;
  inMs: number;
  outMs: number;
  sourceDurationMs: number;
  volumePct: number;
  muted: boolean;
  fadeInMs: number;
  fadeOutMs: number;
}

export interface StickerItem {
  id: string;
  kind: 'sticker';
  startMs: number;
  durationMs: number;
  emoji?: string;
  assetId?: string;
  transform: Transform;
}

export type CharacterAnimation = 'idle' | 'wave' | 'dance';
export const CHARACTER_ANIMATIONS: readonly CharacterAnimation[] = ['idle', 'wave', 'dance'];

/** A 3D character drawn over the video (Three.js); `transform` places it in the frame like a sticker. */
export interface CharacterItem {
  id: string;
  kind: 'character';
  startMs: number;
  durationMs: number;
  name: string;
  animation: CharacterAnimation;
  color: string;
  transform: Transform;
}

export type TimelineItem = VideoItem | TextItem | SubtitleItem | AudioItem | StickerItem | CharacterItem;

export interface Track {
  kind: TrackKind;
  items: TimelineItem[];
}

export interface SubtitleStyle {
  fontSizePx: number;
  color: string;
  backgroundColor: string | null;
  y: number;
}

export interface Timeline {
  version: 1;
  tracks: Track[];
  subtitleStyle: SubtitleStyle;
  /** Scenes already placed once, so an item the user removed is not re-added by syncScenes. */
  placedSceneIds: string[];
}

export interface MediaAsset {
  id: string;
  name: string;
  type: string;
  kind: 'audio' | 'image';
  data: Blob;
  durationMs?: number;
}

export const TRACK_ORDER: readonly TrackKind[] = ['text', 'video', 'sticker', 'character', 'audio', 'subtitle'];
export const MIN_ITEM_MS = 100;

export function defaultTransform(): Transform {
  return { x: 0, y: 0, widthPct: 100, heightPct: 100, rotationDeg: 0, opacityPct: 100 };
}

export function newId(): string {
  return crypto.randomUUID();
}

export function createVideoItem(sceneId: string, sourceDurationMs: number): VideoItem {
  return {
    id: newId(),
    kind: 'video',
    sceneId,
    inMs: 0,
    outMs: sourceDurationMs,
    sourceDurationMs,
    speed: 1,
    transform: defaultTransform(),
    filter: 'none',
    volumePct: 100,
    muted: false,
    fadeInMs: 0,
    fadeOutMs: 0,
  };
}

export function createTextItem(startMs: number, durationMs = 3000, text = 'Văn bản'): TextItem {
  return {
    id: newId(),
    kind: 'text',
    startMs,
    durationMs,
    text,
    fontFamily: 'Inter',
    fontSizePx: 48,
    color: '#ffffff',
    backgroundColor: null,
    transform: defaultTransform(),
  };
}

export function createSubtitleItem(startMs: number, endMs: number, text: string): SubtitleItem {
  return { id: newId(), kind: 'subtitle', startMs, endMs, text };
}

export function createAudioItem(assetId: string, startMs: number, sourceDurationMs: number): AudioItem {
  return {
    id: newId(),
    kind: 'audio',
    assetId,
    startMs,
    inMs: 0,
    outMs: sourceDurationMs,
    sourceDurationMs,
    volumePct: 100,
    muted: false,
    fadeInMs: 0,
    fadeOutMs: 0,
  };
}

export function createStickerItem(startMs: number, durationMs = 3000): StickerItem {
  return { id: newId(), kind: 'sticker', startMs, durationMs, transform: defaultTransform() };
}

export function createCharacterItem(startMs: number, durationMs = 5000): CharacterItem {
  return {
    id: newId(),
    kind: 'character',
    startMs,
    durationMs,
    name: 'Nhân vật 3D',
    animation: 'wave',
    color: '#5b8cff',
    transform: { ...defaultTransform(), widthPct: 40, heightPct: 70 },
  };
}

export function emptyTimeline(): Timeline {
  return {
    version: 1,
    tracks: TRACK_ORDER.map((kind) => ({ kind, items: [] })),
    subtitleStyle: { fontSizePx: 36, color: '#ffffff', backgroundColor: '#00000099', y: 85 },
    placedSceneIds: [],
  };
}

/** Duration an item occupies on the timeline (after speed for video). */
export function itemDurationMs(item: TimelineItem): number {
  switch (item.kind) {
    case 'video':
      return Math.round((item.outMs - item.inMs) / item.speed);
    case 'audio':
      return item.outMs - item.inMs;
    case 'subtitle':
      return item.endMs - item.startMs;
    default:
      return item.durationMs;
  }
}

export function videoTrack(timeline: Timeline): VideoItem[] {
  const items: VideoItem[] = [];
  for (const track of timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const item of track.items) if (item.kind === 'video') items.push(item);
  }
  return items;
}

function sceneDurationMs(scene: SceneClip): number {
  return Math.max(MIN_ITEM_MS, Math.round(scene.durationSeconds * 1000));
}

function indexSceneChanges(placedIds: readonly string[], scenes: readonly SceneClip[]) {
  const placed = new Set(placedIds);
  const sceneIds = new Set<string>();
  const withVideo = new Set<string>();
  const fresh: SceneClip[] = [];
  const freshIds: string[] = [];
  for (const scene of scenes) {
    sceneIds.add(scene.id);
    if (!scene.video) continue;
    withVideo.add(scene.id);
    if (!placed.has(scene.id)) {
      fresh.push(scene);
      freshIds.push(scene.id);
    }
  }
  return { withVideo, fresh, freshIds, pruned: placedIds.filter((id) => sceneIds.has(id)) };
}

/** Append scenes that have a video and were never placed; drop items whose scene or video is gone. */
export function syncScenes(timeline: Timeline, scenes: readonly SceneClip[]): Timeline {
  const { withVideo, fresh, pruned, freshIds } = indexSceneChanges(timeline.placedSceneIds, scenes);
  const hasStale = timeline.tracks.some((track) =>
    track.items.some((item) => item.kind === 'video' && !withVideo.has(item.sceneId)),
  );
  if (!fresh.length && !hasStale && pruned.length === timeline.placedSceneIds.length) return timeline;

  const tracks = timeline.tracks.map((track): Track => {
    if (track.kind !== 'video') return track;
    const kept = track.items.filter((item) => item.kind !== 'video' || withVideo.has(item.sceneId));
    const added = fresh.map((scene) => createVideoItem(scene.id, sceneDurationMs(scene)));
    const items = [...kept, ...added];
    const first = items[0];
    if (first && first.kind === 'video' && first.transitionIn) {
      const { transitionIn: _dropped, ...rest } = first;
      items[0] = rest;
    }
    return { kind: 'video', items };
  });
  return { ...timeline, tracks, placedSceneIds: [...pruned, ...freshIds] };
}

/** Lazy migration: an old project has only scenes, so build the timeline from them. */
export function ensureTimeline(project: Pick<VideoProject, 'timeline' | 'scenes'>): Timeline {
  return project.timeline ?? syncScenes(emptyTimeline(), project.scenes ?? []);
}

/** Align items of a scene with the real media duration found when the video loads (clamps outMs, never below MIN_ITEM_MS). */
export function reconcileSourceDuration(timeline: Timeline, sceneId: string, realMs: number): Timeline {
  if (!Number.isFinite(realMs) || realMs < MIN_ITEM_MS) return timeline;
  const real = Math.round(realMs);
  let changed = false;
  const tracks = timeline.tracks.map((track): Track => {
    if (track.kind !== 'video') return track;
    const items = track.items.map((item): TimelineItem => {
      if (item.kind !== 'video' || item.sceneId !== sceneId || item.sourceDurationMs === real) return item;
      changed = true;
      const outMs = item.outMs === item.sourceDurationMs ? real : Math.min(item.outMs, real);
      const inMs = Math.min(item.inMs, Math.max(0, outMs - MIN_ITEM_MS));
      return { ...item, sourceDurationMs: real, outMs, inMs };
    });
    return { ...track, items };
  });
  return changed ? { ...timeline, tracks } : timeline;
}
