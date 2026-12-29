import { Icon } from '@/components/Icon';
import { RATIOS } from '@/features/chat/flow';
import {
  itemsAt,
  layoutVideoTrack,
  sourceTimeAt,
  totalDurationMs,
  type LaidOutClip,
} from '@/features/editor/composition.ts';
import type { CharacterItem, Timeline } from '@/features/editor/timelineModel.ts';
import type { AspectRatio, VideoProject } from '@/project';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';

// Three.js is only fetched when a character appears in the preview.
const CharacterLayer = lazy(() => import('@/features/editor/CharacterLayer.tsx'));

function fmtTime(totalMs: number) {
  const time = Math.max(0, Math.floor(totalMs / 1000));
  return `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`;
}

/** Clip shown at `ms`: the latest active clip (incoming one in a transition), else the last clip once past the end. */
function pickClip(clips: LaidOutClip[], timeline: Timeline, ms: number): LaidOutClip | null {
  const active = itemsAt(timeline, ms).video;
  return active[active.length - 1] ?? clips[clips.length - 1] ?? null;
}

interface PreviewProps {
  project: VideoProject;
  timeline: Timeline;
  playheadMs: number;
  playing: boolean;
  onSeek: (ms: number) => void;
  onPlayingChange: (playing: boolean) => void;
  /** Real media duration read from the loaded video (ms), so the model can clamp trims. */
  onProbeDuration: (sceneId: string, durationMs: number) => void;
  onRatio: (ratio: AspectRatio) => void;
}

const ctl =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-[#d0d4d1] hover:enabled:bg-[rgba(255,255,255,.12)] hover:enabled:text-white disabled:cursor-default disabled:opacity-45';

function clipTime(
  cur: LaidOutClip,
  all: LaidOutClip[],
  video: HTMLVideoElement | null,
  mediaReady: boolean,
  ms: number,
  dt: number,
) {
  // Đoạn chưa có tệp video (hoặc tệp lỗi): chạy theo đồng hồ để không dừng đứng giữa chừng và các đoạn sau vẫn phát tiếp.
  if (!mediaReady || video?.error) {
    ms = Math.min(cur.endMs, ms + dt);
  } else if (video && video.readyState >= 2 && !video.seeking) {
    const srcMs = video.currentTime * 1000;
    if (srcMs >= cur.item.outMs - 1 || video.ended) {
      const next = all[all.indexOf(cur) + 1];
      ms = next ? Math.max(ms, next.startMs) : cur.endMs;
      if (!next) video.pause();
    } else {
      ms = Math.max(cur.startMs, cur.startMs + (srcMs - cur.item.inMs) / cur.item.speed);
    }
  }
  return ms;
}

export function Preview({
  project,
  timeline,
  playheadMs,
  playing,
  onSeek,
  onPlayingChange,
  onProbeDuration,
  onRatio,
}: PreviewProps) {
  const scenes = project.scenes;
  const [urls, setUrls] = useState<Map<string, string>>(() => new Map());
  const [muted, setMuted] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const emitted = useRef(playheadMs);

  useEffect(() => {
    const next = new Map<string, string>();
    for (const scene of scenes ?? []) if (scene.video) next.set(scene.id, URL.createObjectURL(scene.video));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [scenes]);

  const clips = useMemo(() => layoutVideoTrack(timeline), [timeline]);
  const totalMs = useMemo(() => totalDurationMs(timeline), [timeline]);
  const current = pickClip(clips, timeline, playheadMs);
  const src = current ? urls.get(current.item.sceneId) : null;

  const latest = useRef({ current, clips, totalMs, playing, playheadMs, muted, src });
  latest.current = { current, clips, totalMs, playing, playheadMs, muted, src };

  /** Bring the <video> in line with the composition: source time, rate, volume and play state. */
  function sync(seekThresholdSec: number) {
    const video = videoRef.current;
    const { current: cur, playing: isPlaying, muted: isMuted } = latest.current;
    const ms = emitted.current;
    if (!video || !cur) return;
    const item = cur.item;
    const target = sourceTimeAt(item, ms - cur.startMs) / 1000;
    video.playbackRate = Math.min(16, Math.max(0.0625, item.speed));
    video.muted = isMuted || item.muted;
    video.volume = Math.min(1, Math.max(0, item.volumePct / 100));
    if (video.readyState >= 1 && Math.abs(video.currentTime - target) > seekThresholdSec) video.currentTime = target;
    const shouldPlay = isPlaying && ms < cur.endMs;
    if (shouldPlay && video.paused) video.play().catch(() => onPlayingChange(false));
    else if (!shouldPlay && !video.paused) video.pause();
  }

  // External playhead change (scrub, click ruler, split/undo): re-seek. Own ticks keep emitted === playheadMs.
  useEffect(() => {
    if (Math.abs(playheadMs - emitted.current) > 50 || !playing) emitted.current = playheadMs;
    sync(playing ? 0.15 : 0.02);
  }, [playheadMs, playing, current?.item, src, muted]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const { current: cur, clips: all, totalMs: total, src: mediaSrc } = latest.current;
      const video = videoRef.current;
      let ms = emitted.current;
      if (cur && ms < cur.endMs) {
        ms = clipTime(cur, all, video, !!mediaSrc, ms, dt);
      } else {
        ms += dt;
      }
      if (ms >= total) {
        emitted.current = total;
        onSeek(total);
        onPlayingChange(false);
        return;
      }
      if (Math.abs(ms - emitted.current) >= 1) {
        emitted.current = ms;
        onSeek(ms);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  function toggle() {
    if (!clips.length) return;
    if (!playing && playheadMs >= totalMs) {
      emitted.current = 0;
      onSeek(0);
    }
    onPlayingChange(!playing);
  }
  function fullscreen() {
    void frameRef.current?.requestFullscreen?.().catch(() => {});
  }
  function onMetadata() {
    const video = videoRef.current;
    const cur = latest.current.current;
    if (video && cur && Number.isFinite(video.duration))
      onProbeDuration(cur.item.sceneId, Math.round(video.duration * 1000));
    sync(0.02);
  }

  function seekAt(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    onSeek(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * totalMs));
  }
  const progress = totalMs ? Math.min(100, (playheadMs / totalMs) * 100) : 0;
  const hasVideo = Boolean(src);
  const characters = useMemo(
    () => itemsAt(timeline, playheadMs).others.filter((item): item is CharacterItem => item.kind === 'character'),
    [timeline, playheadMs],
  );
  function renderPlaybackControls() {
    return (
      <div className="flex min-h-[52px] items-center gap-3 px-4 text-[13px] text-[#d0d4d1]">
        <button
          type="button"
          className={ctl}
          disabled={!hasVideo}
          onClick={toggle}
          aria-label={playing ? 'Tạm dừng' : 'Phát video'}
        >
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </button>
        <span>
          {fmtTime(playheadMs)} / {fmtTime(totalMs)}
        </span>
        {renderTimelineScrubber(hasVideo, totalMs, playheadMs, seekAt, onSeek, progress)}
        <label className="relative inline-flex items-center rounded-md border border-[#4a5160] text-[#d0d4d1] focus-within:outline-2 focus-within:outline-(--blue)">
          <span className="sr-only">Khung hình</span>
          <select
            className="cursor-pointer appearance-none border-0 bg-transparent py-1 pr-5 pl-[9px] text-[13px] text-inherit outline-0"
            value={project.aspectRatio}
            onChange={(event) => onRatio(event.target.value as AspectRatio)}
          >
            {RATIOS.map((ratio) => (
              <option key={ratio} value={ratio} className="text-black">
                {ratio}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute right-1.5 text-[11px]" aria-hidden="true">
            ⌄
          </span>
        </label>
        <button
          type="button"
          className={ctl}
          disabled={!hasVideo}
          onClick={() => setMuted((value) => !value)}
          title={muted ? 'Bật tiếng' : 'Tắt tiếng'}
          aria-label={muted ? 'Bật tiếng' : 'Tắt tiếng'}
          aria-pressed={muted}
        >
          <Icon name={muted ? 'mute' : 'volume'} size={16} />
        </button>
        <button
          type="button"
          className={ctl}
          disabled={!hasVideo}
          onClick={fullscreen}
          title="Toàn màn hình"
          aria-label="Toàn màn hình"
        >
          <Icon name="fullscreen" size={16} />
        </button>
      </div>
    );
  }

  return (
    <section
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-[#15181d] text-[#f5f6f5]"
      aria-label="Video preview"
    >
      <div className="flex min-h-[46px] items-center justify-between gap-2 px-4">
        <strong className="text-[17px]">Xem trước</strong>
      </div>
      <div className="relative mx-3 mt-0 mb-1 block min-h-0 flex-1 rounded-md bg-[#20242b]">
        <div
          ref={frameRef}
          className="absolute inset-x-0 inset-y-3 m-auto grid h-[calc(100%-24px)] max-w-[calc(100%-24px)] place-items-center overflow-hidden rounded-[10px] border border-dashed border-[#4a5160] bg-[#15181d]"
          style={{ aspectRatio: project.aspectRatio.replace(':', ' / ') }}
        >
          {hasVideo ? (
            <video
              ref={videoRef}
              className="size-full rounded-[inherit] bg-black object-contain"
              {...(src != null && { src })}
              playsInline
              preload="auto"
              onLoadedMetadata={onMetadata}
              onLoadedData={() => sync(0.02)}
            />
          ) : (
            <div className="flex flex-col items-center gap-[9px] p-3 text-center text-[#d5dad6]">
              <span
                className="grid size-9 place-items-center rounded-full border border-[#535957] text-[13px] text-[#a9b4aa]"
                aria-hidden="true"
              >
                ▶
              </span>
              <strong className="text-sm">Video sẽ hiển thị tại đây</strong>
              <p className="m-0 max-w-[220px] text-xs leading-normal text-[#a7afaa]">
                Tạo video ở khung Media, các video sẽ tự chạy nối tiếp tại đây.
              </p>
            </div>
          )}
          {characters.length > 0 ? (
            <Suspense fallback={null}>
              <CharacterLayer items={characters} playheadMs={playheadMs} />
            </Suspense>
          ) : null}
        </div>
      </div>
      {renderPlaybackControls()}
    </section>
  );
}

function renderTimelineScrubber(
  hasVideo: boolean,
  totalMs: number,
  playheadMs: number,
  seekAt: (event: React.PointerEvent<HTMLDivElement>) => void,
  onSeek: (ms: number) => void,
  progress: number,
) {
  return (
    <div
      className={'group relative flex h-5 flex-1 items-center ' + (hasVideo ? 'cursor-pointer touch-none' : '')}
      role="slider"
      aria-label="Thanh thời gian"
      aria-valuemin={0}
      aria-valuemax={totalMs}
      aria-valuenow={Math.round(playheadMs)}
      tabIndex={hasVideo ? 0 : -1}
      aria-disabled={!hasVideo}
      onPointerDown={(event) => {
        if (!hasVideo) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        seekAt(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) seekAt(event);
      }}
      onKeyDown={(event) => {
        if (!hasVideo) return;
        if (event.key === 'ArrowRight') onSeek(Math.min(totalMs, playheadMs + 1000));
        else if (event.key === 'ArrowLeft') onSeek(Math.max(0, playheadMs - 1000));
      }}
    >
      <div className="h-1 w-full rounded bg-[#555c59]">
        <div style={{ width: `${progress}%`, height: '100%', background: '#fff', borderRadius: 'inherit' }} />
      </div>
      {hasVideo ? (
        <span
          className="pointer-events-none absolute size-3 -translate-x-1/2 rounded-full bg-white shadow"
          style={{ left: `${progress}%` }}
        />
      ) : null}
    </div>
  );
}
