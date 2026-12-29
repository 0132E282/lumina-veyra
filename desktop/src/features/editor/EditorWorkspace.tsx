import { itemRange, totalDurationMs } from '@/features/editor/composition';
import { Preview } from '@/features/editor/Preview';
import { PropertiesPanel } from '@/features/editor/PropertiesPanel';
import { Timeline, clampZoom } from '@/features/editor/Timeline';
import { MIN_ITEM_MS, ensureTimeline, reconcileSourceDuration, syncScenes } from '@/features/editor/timelineModel';
import { createEditorState, findItem, reducer } from '@/features/editor/timelineState';
import { useEditorShortcuts } from '@/features/editor/useEditorShortcuts';
import type { VideoProject } from '@/project';
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';

const PERSIST_DELAY_MS = 400;

function canSplitAt(
  timeline: ReturnType<typeof ensureTimeline>,
  selected: ReturnType<typeof findItem> | null,
  playheadMs: number,
) {
  const selectedRange = selected ? itemRange(timeline, selected) : null;
  return Boolean(
    selectedRange &&
    playheadMs - selectedRange.startMs >= MIN_ITEM_MS &&
    selectedRange.endMs - playheadMs >= MIN_ITEM_MS,
  );
}

export function EditorWorkspace({
  project,
  onUpdate,
  mediaPanel,
}: {
  project: VideoProject;
  onUpdate: (changes: Partial<VideoProject>) => Promise<void>;
  mediaPanel: ReactNode;
}) {
  const scenes = project.scenes ?? [];
  const [state, dispatch] = useReducer(reducer, project, (initial) =>
    createEditorState(syncScenes(ensureTimeline(initial), initial.scenes ?? [])),
  );

  const latest = useRef({ project, onUpdate, timeline: state.timeline, totalMs: 0 });
  latest.current = { project, onUpdate, timeline: state.timeline, totalMs: totalDurationMs(state.timeline) };

  useEffect(() => {
    dispatch({ type: 'replace', timeline: syncScenes(latest.current.timeline, project.scenes ?? []) });
  }, [project.scenes]);

  function persistPending() {
    const { project: current, onUpdate: update, timeline } = latest.current;
    if (timeline !== current.timeline) void update({ timeline });
  }

  const dragging = state.gesture !== null;
  useEffect(() => {
    if (dragging) return;
    const timer = window.setTimeout(persistPending, PERSIST_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state.timeline, dragging]);

  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pxPerSec, setPxPerSec] = useState(80);
  const totalMs = totalDurationMs(state.timeline);

  const seek = useCallback((ms: number) => setPlayheadMs(Math.max(0, Math.round(ms))), []);
  const scrub = useCallback(
    (ms: number) => {
      setPlaying(false);
      seek(Math.min(ms, latest.current.totalMs));
    },
    [seek],
  );
  const probeDuration = useCallback((sceneId: string, durationMs: number) => {
    const next = reconcileSourceDuration(latest.current.timeline, sceneId, durationMs);
    if (next !== latest.current.timeline) dispatch({ type: 'replace', timeline: next });
  }, []);

  // Removing/trimming can shorten the timeline under the playhead.
  useEffect(() => {
    if (playheadMs > totalMs) setPlayheadMs(totalMs);
  }, [totalMs, playheadMs]);

  const selected = state.selectedId ? findItem(state.timeline, state.selectedId) : null;
  const canSplit = canSplitAt(state.timeline, selected, playheadMs);
  const undo = () => dispatch({ type: 'undo' });
  const redo = () => dispatch({ type: 'redo' });
  const split = () => {
    if (selected && canSplit) dispatch({ type: 'split', id: selected.id, playheadMs });
  };
  const remove = () => {
    if (selected) dispatch({ type: 'remove', id: selected.id });
  };
  const togglePlay = () => {
    if (!state.timeline.tracks.some((track) => track.kind === 'video' && track.items.length)) return;
    if (!playing && playheadMs >= totalMs) setPlayheadMs(0);
    setPlaying(!playing);
  };
  useEditorShortcuts({ undo, redo, split, remove, togglePlay });

  const durationSeconds = project.durationSeconds ?? (project.durationMinutes ?? 1) * 60;
  return (
    <section
      className="flex min-h-0 min-w-0 flex-[1_1_0] flex-col gap-3 px-3.5 pt-3.5 pb-0 dark:bg-(--base) dark:text-(--ink)"
      aria-label="Workspace chỉnh sửa video"
    >
      <div className="grid min-h-0 min-w-0 flex-[1_1_0] grid-cols-[minmax(150px,24%)_minmax(0,1fr)_minmax(170px,26%)] gap-3 p-0 max-[900px]:min-h-[420px]">
        {mediaPanel}
        <Preview
          project={project}
          timeline={state.timeline}
          playheadMs={playheadMs}
          playing={playing}
          onSeek={seek}
          onPlayingChange={setPlaying}
          onProbeDuration={probeDuration}
          onRatio={(ratio) => {
            void onUpdate({ aspectRatio: ratio });
          }}
        />
        <PropertiesPanel
          item={selected}
          {...(selected?.kind === 'video' && { title: scenes.find((scene) => scene.id === selected.sceneId)?.title })}
        />
      </div>
      <Timeline
        timeline={state.timeline}
        scenes={scenes}
        durationSeconds={durationSeconds}
        selectedId={state.selectedId}
        playheadMs={playheadMs}
        pxPerSec={pxPerSec}
        canUndo={state.past.length > 0 && !dragging}
        canRedo={state.future.length > 0 && !dragging}
        canSplit={canSplit && !dragging}
        canRemove={Boolean(selected) && !dragging}
        dispatch={dispatch}
        onScrub={scrub}
        onPxPerSecChange={(value) => setPxPerSec(clampZoom(value))}
        onUndo={undo}
        onRedo={redo}
        onSplit={split}
        onRemove={remove}
      />
    </section>
  );
}
