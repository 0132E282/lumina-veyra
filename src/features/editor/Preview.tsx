import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import type { VideoProject } from "@/project";
import { itemsAt, layoutVideoTrack, sourceTimeAt, totalDurationMs, type LaidOutClip } from "@/features/editor/composition.ts";
import type { Timeline } from "@/features/editor/timelineModel.ts";

function fmtTime(totalMs: number) {
  const t = Math.max(0, Math.floor(totalMs / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Clip shown at `ms`: the latest active clip (incoming one in a transition), else the last clip once past the end. */
function pickClip(clips: LaidOutClip[], timeline: Timeline, ms: number): LaidOutClip | undefined {
  const active = itemsAt(timeline, ms).video;
  return active[active.length - 1] ?? clips[clips.length - 1];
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
}

export function Preview({ project, timeline, playheadMs, playing, onSeek, onPlayingChange, onProbeDuration }: PreviewProps) {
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
  const src = current ? urls.get(current.item.sceneId) : undefined;

  const latest = useRef({ current, clips, totalMs, playing, playheadMs, muted });
  latest.current = { current, clips, totalMs, playing, playheadMs, muted };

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
      const { current: cur, clips: all, totalMs: total } = latest.current;
      const video = videoRef.current;
      let ms = emitted.current;
      if (cur && ms < cur.endMs) {
        if (video && video.readyState >= 2 && !video.seeking) {
          const srcMs = video.currentTime * 1000;
          if (srcMs >= cur.item.outMs - 1 || video.ended) {
            const next = all[all.indexOf(cur) + 1];
            ms = next ? Math.max(ms, next.startMs) : cur.endMs;
            if (!next) video.pause();
          } else {
            ms = Math.max(cur.startMs, cur.startMs + (srcMs - cur.item.inMs) / cur.item.speed);
          }
        }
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
    if (!playing && playheadMs >= totalMs) { emitted.current = 0; onSeek(0); }
    onPlayingChange(!playing);
  }
  function fullscreen() { void frameRef.current?.requestFullscreen?.().catch(() => undefined); }
  function onMetadata() {
    const video = videoRef.current;
    const cur = latest.current.current;
    if (video && cur && Number.isFinite(video.duration)) onProbeDuration(cur.item.sceneId, Math.round(video.duration * 1000));
    sync(0.02);
  }

  const progress = totalMs ? Math.min(100, (playheadMs / totalMs) * 100) : 0;
  const hasVideo = Boolean(src);
  return <section className="preview-pane" aria-label="Video preview">
    <div className="preview-pane-header"><strong>Xem trước</strong></div>
    <div className="preview-canvas">
      <div ref={frameRef} className="preview-frame" style={{ aspectRatio: project.aspectRatio.replace(":", " / ") }}>
        {hasVideo
          ? <video ref={videoRef} className="preview-video" src={src} playsInline preload="auto" onLoadedMetadata={onMetadata} onLoadedData={() => sync(0.02)} />
          : <div className="preview-empty"><span aria-hidden="true">▶</span><strong>Video sẽ hiển thị tại đây</strong><p>Tạo video ở khung Media, các video sẽ tự chạy nối tiếp tại đây.</p></div>}
      </div>
    </div>
    <div className="preview-controls">
      <button type="button" disabled={!hasVideo} onClick={toggle} aria-label={playing ? "Tạm dừng" : "Phát video"}><Icon name={playing ? "pause" : "play"} size={16} /></button>
      <span>{fmtTime(playheadMs)} / {fmtTime(totalMs)}</span>
      <div className="preview-track"><div style={{ width: `${progress}%`, height: "100%", background: "#fff", borderRadius: "inherit" }} /></div>
      <span className="ratio-select">{project.aspectRatio} ⌄</span>
      <button type="button" disabled={!hasVideo} onClick={() => setMuted((value) => !value)} title={muted ? "Bật tiếng" : "Tắt tiếng"} aria-label={muted ? "Bật tiếng" : "Tắt tiếng"} aria-pressed={muted}><Icon name={muted ? "mute" : "volume"} size={16} /></button>
      <button type="button" disabled={!hasVideo} onClick={fullscreen} title="Toàn màn hình" aria-label="Toàn màn hình"><Icon name="fullscreen" size={16} /></button>
    </div>
  </section>;
}
