import type { AudioItem, Timeline, TimelineItem, VideoItem } from '@/features/editor/timelineModel.ts';
import { itemDurationMs, videoTrack } from '@/features/editor/timelineModel.ts';

export interface LaidOutClip {
  item: VideoItem;
  startMs: number;
  endMs: number;
  /** Overlap with the previous clip (0 when there is no transition). */
  transitionMs: number;
}

/** Back-to-back layout of the video track; a transition overlaps the previous clip. */
export function layoutVideoTrack(timeline: Timeline): LaidOutClip[] {
  const out: LaidOutClip[] = [];
  let cursor = 0;
  for (const [index, item] of videoTrack(timeline).entries()) {
    const transitionMs = index > 0 && item.transitionIn ? item.transitionIn.durationMs : 0;
    const startMs = Math.max(0, cursor - transitionMs);
    const endMs = startMs + itemDurationMs(item);
    out.push({ item, startMs, endMs, transitionMs });
    cursor = endMs;
  }
  return out;
}

export function itemRange(timeline: Timeline, item: TimelineItem): { startMs: number; endMs: number } {
  if (item.kind === 'video') {
    const clip = layoutVideoTrack(timeline).find((entry) => entry.item.id === item.id);
    return { startMs: clip?.startMs ?? 0, endMs: clip?.endMs ?? 0 };
  }
  return { startMs: item.startMs, endMs: item.startMs + itemDurationMs(item) };
}

export function totalDurationMs(timeline: Timeline): number {
  let total = 0;
  for (const clip of layoutVideoTrack(timeline)) total = Math.max(total, clip.endMs);
  for (const track of timeline.tracks) {
    if (track.kind === 'video') continue;
    for (const item of track.items) total = Math.max(total, itemRange(timeline, item).endMs);
  }
  return total;
}

/** What is visible/audible at a timeline time: video clips (two during a transition) and other active items. */
export function itemsAt(timeline: Timeline, ms: number): { video: LaidOutClip[]; others: TimelineItem[] } {
  const video = layoutVideoTrack(timeline).filter((clip) => ms >= clip.startMs && ms < clip.endMs);
  const others: TimelineItem[] = [];
  for (const track of timeline.tracks) {
    if (track.kind === 'video') continue;
    for (const item of track.items) {
      const { startMs, endMs } = itemRange(timeline, item);
      if (ms >= startMs && ms < endMs) others.push(item);
    }
  }
  return { video, others };
}

/** Source media time for an offset from the item's start on the timeline. */
export function sourceTimeAt(item: VideoItem | AudioItem, offsetMs: number): number {
  const speed = item.kind === 'video' ? item.speed : 1;
  const source = item.inMs + Math.round(offsetMs * speed);
  return Math.min(item.outMs, Math.max(item.inMs, source));
}
