// Run: node --test tests/editor/timeline-ui.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { ensureTimeline, reconcileSourceDuration, videoTrack } from "../../src/features/editor/timelineModel.ts";
import { createEditorState, reducer } from "../../src/features/editor/timelineState.ts";
import { layoutVideoTrack, itemsAt } from "../../src/features/editor/composition.ts";

const blob = new Blob(["x"]);
const scenes = [{ id: "a", title: "a", durationSeconds: 8, description: "", video: blob }, { id: "b", title: "b", durationSeconds: 4, description: "", video: blob }];

test("reconcileSourceDuration clamps untrimmed clip to real duration and is idempotent", () => {
  const timeline = ensureTimeline({ scenes });
  const shorter = reconcileSourceDuration(timeline, "a", 7960);
  const clip = videoTrack(shorter)[0];
  assert.equal(clip.sourceDurationMs, 7960);
  assert.equal(clip.outMs, 7960);
  assert.equal(reconcileSourceDuration(shorter, "a", 7960), shorter);
  assert.equal(reconcileSourceDuration(timeline, "a", 10), timeline);
  assert.equal(reconcileSourceDuration(timeline, "missing", 5000), timeline);
});

test("reconcileSourceDuration keeps a user trim when the real duration is longer", () => {
  let state = createEditorState(ensureTimeline({ scenes }));
  const id = videoTrack(state.timeline)[0].id;
  state = reducer(state, { type: "trimEnd", id, deltaMs: -2000 });
  const next = reconcileSourceDuration(state.timeline, "a", 8100);
  assert.equal(videoTrack(next)[0].outMs, 6000);
  assert.equal(videoTrack(next)[0].sourceDurationMs, 8100);
});

test("gesture drag: trim applied in increments is one undo step", () => {
  let state = createEditorState(ensureTimeline({ scenes }));
  const id = videoTrack(state.timeline)[0].id;
  state = reducer(state, { type: "beginGesture" });
  state = reducer(state, { type: "trimStart", id, deltaMs: 500 });
  state = reducer(state, { type: "trimStart", id, deltaMs: 500 });
  state = reducer(state, { type: "endGesture" });
  assert.equal(videoTrack(state.timeline)[0].inMs, 1000);
  state = reducer(state, { type: "undo" });
  assert.equal(videoTrack(state.timeline)[0].inMs, 0);
});

test("playhead at a split point resolves to the second clip, speed 2 halves layout", () => {
  let state = createEditorState(ensureTimeline({ scenes }));
  const id = videoTrack(state.timeline)[0].id;
  state = reducer(state, { type: "split", id, playheadMs: 3000 });
  const clips = layoutVideoTrack(state.timeline);
  assert.equal(clips.length, 3);
  assert.equal(itemsAt(state.timeline, 3000).video[0].item.id, clips[1].item.id);
  state = reducer(state, { type: "updateItem", id: clips[1].item.id, patch: { speed: 2 } });
  assert.equal(layoutVideoTrack(state.timeline)[1].endMs - 3000, 2500);
});
