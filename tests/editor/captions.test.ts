// Run: node --test tests/editor/captions.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { parseSrt, serializeSrt, parseTimestamp, formatTimestamp } from "../../packages/editor-adapter/src/captions.ts";
import { validateAudio, fontStack, PRESET_SIZES } from "../../packages/editor-adapter/src/overlays.ts";

test("valid Vietnamese SRT round-trips", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,500\nXin chào\nViệt Nam\n\n2\n00:00:03,000 --> 00:00:04,000\nTạm biệt\n";
  const r = parseSrt(srt);
  assert.equal(r.issues.length, 0);
  assert.equal(r.cues[0]!.text, "Xin chào\nViệt Nam");
  assert.deepEqual(parseSrt(serializeSrt(r.cues)).cues, r.cues);
});

test("invalid timestamps, inverted ranges and overlaps are reported", () => {
  const r = parseSrt("1\n00:00:05,000 --> 00:00:04,000\nx\n\n2\n99:99:99,000 --> 00:00:04,000\ny\n\nno time here\n\n3\n00:00:01,000 --> 00:00:03,000\na\n\n4\n00:00:02,000 --> 00:00:04,000\nb\n");
  const kinds = r.issues.map((i) => i.kind).sort();
  assert.deepEqual(kinds, ["bad_time", "end_before_start", "malformed", "overlap"]);
});

test("timestamps and BOM/CRLF", () => {
  assert.equal(parseTimestamp("01:02:03,004"), 3_723_004);
  assert.equal(parseTimestamp("00:00:01.5"), 1500);
  assert.equal(parseTimestamp("00:60:00,000"), null);
  assert.equal(formatTimestamp(3_723_004), "01:02:03,004");
  assert.equal(parseSrt("﻿1\r\n00:00:01,000 --> 00:00:02,000\r\nok\r\n").cues.length, 1);
  assert.deepEqual(parseSrt("  "), { cues: [], issues: [] });
});

test("audio and presets and font fallback", () => {
  assert.deepEqual(validateAudio({ startMs: 0, endMs: 1000, volumePct: 100, muted: false, fadeInMs: 200, fadeOutMs: 200 }), []);
  assert.deepEqual(validateAudio({ startMs: 5, endMs: 5, volumePct: 500, muted: false, fadeInMs: 0, fadeOutMs: 0 }), ["range", "volume"]);
  assert.ok(validateAudio({ startMs: 0, endMs: 100, volumePct: 100, muted: false, fadeInMs: 80, fadeOutMs: 80 }).includes("fade_exceeds_duration"));
  assert.equal(PRESET_SIZES["9:16"].height, 1920);
  assert.ok(fontStack("Be Vietnam Pro").startsWith('"Be Vietnam Pro"'));
  assert.ok(!fontStack("x;evil{").includes("evil"));
});
