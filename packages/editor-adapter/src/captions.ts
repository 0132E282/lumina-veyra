// SRT parsing/validation (engine-agnostic). Times are integer milliseconds.

export interface Cue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
}

export type SrtIssue =
  | { kind: "malformed"; line: number }
  | { kind: "bad_time"; cue: number }
  | { kind: "end_before_start"; cue: number }
  | { kind: "overlap"; cue: number; with: number };

export interface SrtResult {
  cues: Cue[];
  issues: SrtIssue[];
}

const TIME = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/;

export function parseTimestamp(value: string): number | null {
  const m = TIME.exec(value.trim());
  if (!m) return null;
  const [h, mi, s, ms] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]!.padEnd(3, "0"))];
  if (mi > 59 || s > 59) return null;
  return ((h * 60 + mi) * 60 + s) * 1000 + ms;
}

export function formatTimestamp(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

function reportOverlaps(cues: Cue[], issues: SrtIssue[]): void {
  const sorted = [...cues].sort((x, y) => x.startMs - y.startMs);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.startMs < sorted[i - 1]!.endMs) issues.push({ kind: "overlap", cue: sorted[i]!.index, with: sorted[i - 1]!.index });
  }
}

export function parseSrt(input: string): SrtResult {
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim();
  const cues: Cue[] = [];
  const issues: SrtIssue[] = [];
  if (text === "") return { cues, issues };
  let line = 1;
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1 || timeIdx > 1) {
      issues.push({ kind: "malformed", line });
      line += lines.length + 1;
      continue;
    }
    const [a, b] = lines[timeIdx]!.split("-->");
    const start = parseTimestamp(a ?? "");
    const end = parseTimestamp(b ?? "");
    const index = cues.length + 1;
    if (start === null || end === null) issues.push({ kind: "bad_time", cue: index });
    else if (end <= start) issues.push({ kind: "end_before_start", cue: index });
    else cues.push({ index, startMs: start, endMs: end, text: lines.slice(timeIdx + 1).join("\n") });
    line += lines.length + 1;
  }
  reportOverlaps(cues, issues);
  return { cues, issues };
}

export function serializeSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${formatTimestamp(c.startMs)} --> ${formatTimestamp(c.endMs)}\n${c.text}\n`).join("\n");
}
