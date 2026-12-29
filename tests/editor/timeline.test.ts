// Run: node --test tests/editor/timeline.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { ensureTimeline, syncScenes, videoTrack, createTextItem, createVideoItem, emptyTimeline } from "../../src/features/editor/timelineModel.ts";
import { layoutVideoTrack, totalDurationMs } from "../../src/features/editor/composition.ts";
import { createEditorState, reducer, findItem, HISTORY_LIMIT } from "../../src/features/editor/timelineState.ts";

const blob = new Blob(["x"]);
const scene = (id, seconds, video) => ({ id, title: id, durationSeconds: seconds, description: "", ...(video && { video: blob }) });
const stateFor = (scenes) => createEditorState(ensureTimeline({ scenes }));
const ids = (timeline) => videoTrack(timeline).map((item) => item.sceneId);

test("TST-023 ensureTimeline builds video track from scenes with video, in order", () => {
  const timeline = ensureTimeline({ scenes: [scene("a", 4, true), scene("b", 4, false), scene("c", 6, true)] });
  assert.deepEqual(ids(timeline), ["a", "c"]);
  assert.equal(timeline.tracks.length, 5);
  assert.equal(videoTrack(timeline)[1].sourceDurationMs, 6000);
});

test("TST-023 syncScenes appends new video, drops removed scene, keeps existing timeline", () => {
  const scenes = [scene("a", 4, true), scene("b", 4, false), scene("c", 6, true)];
  const timeline = ensureTimeline({ scenes });
  assert.equal(syncScenes(timeline, scenes), timeline);
  const withB = syncScenes(timeline, scenes.map((s) => (s.id === "b" ? { ...s, video: blob } : s)));
  assert.deepEqual(ids(withB), ["a", "c", "b"]);
  const without = syncScenes(withB, [scene("a", 4, true), scene("b", 4, true)]);
  assert.deepEqual(ids(without), ["a", "b"]);
  const existing = { ...emptyTimeline(), tracks: timeline.tracks };
  assert.equal(ensureTimeline({ timeline: existing, scenes }), existing);
});

test("syncScenes does not re-add a scene whose item the user removed", () => {
  const scenes = [scene("a", 4, true), scene("b", 4, true)];
  let state = stateFor(scenes);
  state = reducer(state, { type: "remove", id: videoTrack(state.timeline)[0].id });
  assert.equal(syncScenes(state.timeline, scenes), state.timeline);
});

test("TST-002 moveVideo 2->0 keeps back-to-back layout; moveItem snaps to 100 ms", () => {
  let state = stateFor([scene("a", 2, true), scene("b", 3, true), scene("c", 4, true)]);
  state = reducer(state, { type: "moveVideo", fromIdx: 2, toIdx: 0 });
  assert.deepEqual(ids(state.timeline), ["c", "a", "b"]);
  const layout = layoutVideoTrack(state.timeline);
  assert.deepEqual(layout.map((c) => [c.startMs, c.endMs]), [[0, 4000], [4000, 6000], [6000, 9000]]);
  const text = createTextItem(0, 2000);
  state = reducer(state, { type: "addItem", trackKind: "text", item: text });
  state = reducer(state, { type: "moveItem", id: text.id, startMs: 4960 });
  assert.equal(findItem(state.timeline, text.id).startMs, 5000);
  assert.equal(findItem(state.timeline, text.id).durationMs, 2000);
  assert.equal(reducer(state, { type: "moveItem", id: videoTrack(state.timeline)[0].id, startMs: 1000 }), state);
});

test("TST-003 split 0-8s at 3s gives continuous source; near edge or outside rejected", () => {
  let state = stateFor([scene("a", 8, true)]);
  const [clip] = videoTrack(state.timeline);
  state = reducer(state, { type: "split", id: clip.id, playheadMs: 3000 });
  const [first, second] = layoutVideoTrack(state.timeline);
  assert.deepEqual([first.startMs, first.endMs, second.startMs, second.endMs], [0, 3000, 3000, 8000]);
  assert.deepEqual([first.item.inMs, first.item.outMs, second.item.inMs, second.item.outMs], [0, 3000, 3000, 8000]);
  for (const playheadMs of [50, 8000, 7950, 9000, -5]) {
    const base = stateFor([scene("a", 8, true)]);
    assert.equal(reducer(base, { type: "split", id: videoTrack(base.timeline)[0].id, playheadMs }), base);
  }
});

test("TST-004 remove drops the item only; selection cleared", () => {
  const scenes = [scene("a", 2, true), scene("b", 3, true)];
  let state = stateFor(scenes);
  const [a] = videoTrack(state.timeline);
  state = reducer(reducer(state, { type: "select", id: a.id }), { type: "remove", id: a.id });
  assert.deepEqual(ids(state.timeline), ["b"]);
  assert.equal(state.selectedId, null);
  assert.deepEqual(layoutVideoTrack(state.timeline)[0].startMs, 0);
  assert.equal(scenes.length, 2);
});

test("TST-005 trim respects source bounds, 100 ms minimum and speed", () => {
  let state = stateFor([scene("a", 8, true)]);
  const [clip] = videoTrack(state.timeline);
  state = reducer(state, { type: "trimStart", id: clip.id, deltaMs: 1000 });
  let now = videoTrack(state.timeline)[0];
  assert.equal(now.inMs, 1000);
  assert.equal(layoutVideoTrack(state.timeline)[0].endMs, 7000);
  assert.equal(reducer(state, { type: "trimStart", id: clip.id, deltaMs: -2000 }), state);
  assert.equal(reducer(state, { type: "trimEnd", id: clip.id, deltaMs: 1 }), state);
  assert.equal(reducer(state, { type: "trimEnd", id: clip.id, deltaMs: -6950 }), state);
  state = reducer(state, { type: "updateItem", id: clip.id, patch: { speed: 2 } });
  state = reducer(state, { type: "trimStart", id: clip.id, deltaMs: 500 });
  now = videoTrack(state.timeline)[0];
  assert.equal(now.inMs, 2000);
});

test("TST-008 undo/redo through 5 steps and redo cleared by a new action", () => {
  let state = stateFor([scene("a", 8, true), scene("b", 4, true)]);
  const initial = state.timeline;
  const [a, b] = videoTrack(state.timeline);
  const steps = [
    { type: "moveVideo", fromIdx: 1, toIdx: 0 },
    { type: "split", id: a.id, playheadMs: 7000 },
    { type: "trimStart", id: b.id, deltaMs: 500 },
    { type: "updateItem", id: b.id, patch: { volumePct: 50 } },
    { type: "remove", id: b.id },
  ];
  const snapshots = [state.timeline];
  for (const step of steps) {
    state = reducer(state, step);
    assert.notEqual(state.timeline, snapshots.at(-1));
    snapshots.push(state.timeline);
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    state = reducer(state, { type: "undo" });
    assert.equal(state.timeline, snapshots[i]);
  }
  assert.equal(state.timeline, initial);
  assert.equal(reducer(state, { type: "undo" }), state);
  for (let i = 1; i <= steps.length; i++) {
    state = reducer(state, { type: "redo" });
    assert.equal(state.timeline, snapshots[i]);
  }
  assert.equal(reducer(state, { type: "redo" }), state);
  state = reducer(state, { type: "undo" });
  state = reducer(state, { type: "updateItem", id: a.id, patch: { volumePct: 10 } });
  assert.equal(state.future.length, 0);

});

test("TST-008 a gesture occupies one history step", () => {
  let g = stateFor([scene("a", 8, true)]);
  const base = g.timeline;
  const [clip] = videoTrack(g.timeline);
  g = reducer(g, { type: "beginGesture" });
  for (const d of [100, 100, 100]) g = reducer(g, { type: "trimStart", id: clip.id, deltaMs: d });
  g = reducer(g, { type: "endGesture" });
  assert.equal(videoTrack(g.timeline)[0].inMs, 300);
  assert.equal(g.past.length, 1);
  assert.equal(reducer(g, { type: "undo" }).timeline, base);
  const idle = reducer(reducer(stateFor([scene("a", 8, true)]), { type: "beginGesture" }), { type: "endGesture" });
  assert.equal(idle.past.length, 0);

});

test("TST-008 history retains the most recent 100 actions", () => {
  let capped = stateFor([scene("a", 8, true)]);
  const id = videoTrack(capped.timeline)[0].id;
  for (let i = 0; i < HISTORY_LIMIT + 20; i++) capped = reducer(capped, { type: "updateItem", id, patch: { volumePct: i % 2 ? 100 : 90 } });
  assert.equal(capped.past.length, HISTORY_LIMIT);
});

test("TST-018 updateItem in/out valid and invalid; audio volume/fade validated", () => {
  let state = stateFor([scene("a", 8, true)]);
  const [clip] = videoTrack(state.timeline);
  state = reducer(state, { type: "updateItem", id: clip.id, patch: { inMs: 2000, outMs: 6000 } });
  const now = videoTrack(state.timeline)[0];
  assert.deepEqual([now.inMs, now.outMs], [2000, 6000]);
  for (const patch of [{ inMs: -1 }, { outMs: 9000 }, { inMs: 6000 }, { inMs: 5950 }, { volumePct: 401 }, { fadeInMs: 3000, fadeOutMs: 2000 }, { speed: 0 }, { bogus: 1 }]) {
    assert.equal(reducer(state, { type: "updateItem", id: clip.id, patch }), state, JSON.stringify(patch));
  }
});

test("TST-019a transition shortens total by its duration; > half of shorter clip rejected", () => {
  let state = stateFor([scene("a", 4, true), scene("b", 6, true)]);
  const [a, b] = videoTrack(state.timeline);
  assert.equal(totalDurationMs(state.timeline), 10000);
  assert.equal(reducer(state, { type: "setTransition", id: a.id, transition: { type: "fade", durationMs: 500 } }), state);
  assert.equal(reducer(state, { type: "setTransition", id: b.id, transition: { type: "fade", durationMs: 2100 } }), state);
  assert.equal(reducer(state, { type: "setTransition", id: b.id, transition: { type: "fade", durationMs: 100 } }), state);
  state = reducer(state, { type: "setTransition", id: b.id, transition: { type: "fade", durationMs: 1000 } });
  assert.equal(totalDurationMs(state.timeline), 9000);
  assert.deepEqual(layoutVideoTrack(state.timeline).map((c) => c.startMs), [0, 3000]);
  assert.equal(reducer(state, { type: "trimEnd", id: a.id, deltaMs: -3000 }), state);
  const cleared = reducer(state, { type: "remove", id: a.id });
  assert.equal(Object.hasOwn(videoTrack(cleared.timeline)[0], "transitionIn"), false);
});

test("replace does not touch history; addItem validates kind and subtitles", () => {
  let state = stateFor([scene("a", 8, true)]);
  const next = syncScenes(state.timeline, []);
  state = reducer(state, { type: "replace", timeline: next });
  assert.equal(state.past.length, 0);
  assert.equal(reducer(state, { type: "addItem", trackKind: "audio", item: createTextItem(0) }), state);
  assert.equal(reducer(state, { type: "addItem", trackKind: "video", item: createVideoItem("x", 50) }), state);
  state = reducer(state, { type: "addSubtitles", cues: [{ startMs: 0, endMs: 1000, text: "Xin chào" }] });
  assert.equal(state.timeline.tracks.find((t) => t.kind === "subtitle").items.length, 1);
  assert.equal(reducer(state, { type: "addSubtitles", cues: [{ startMs: 1000, endMs: 1000, text: "x" }] }), state);
});
