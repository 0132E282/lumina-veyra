// Output presets and audio/overlay parameter validation (engine-agnostic). Whether an operation is
// enabled is decided by the adapter's confirmed capabilities, never assumed here.

export type Preset = "9:16" | "16:9" | "1:1";

export const PRESET_SIZES: Record<Preset, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
};

export interface AudioParams {
  startMs: number;
  endMs: number;
  /** 0..400 percent; 0 with muted=false is allowed (silent but present). */
  volumePct: number;
  muted: boolean;
  fadeInMs: number;
  fadeOutMs: number;
}

export function validateAudio(a: AudioParams): string[] {
  const issues: string[] = [];
  if (!(a.endMs > a.startMs) || a.startMs < 0) issues.push("range");
  if (a.volumePct < 0 || a.volumePct > 400 || !Number.isFinite(a.volumePct)) issues.push("volume");
  if (a.fadeInMs < 0 || a.fadeOutMs < 0) issues.push("fade");
  if (a.fadeInMs + a.fadeOutMs > a.endMs - a.startMs) issues.push("fade_exceeds_duration");
  return issues;
}

/** Font stack with explicit fallbacks that cover Vietnamese diacritics. Licensing of bundled fonts is a separate gate. */
export const VIETNAMESE_FONT_FALLBACK = ["Inter", "Roboto", "Noto Sans", "Segoe UI", "Arial", "sans-serif"];

export function fontStack(preferred?: string): string {
  const safe = preferred && /^[\p{L}\p{N} _-]{1,64}$/u.test(preferred) ? [`"${preferred}"`] : [];
  return [...safe, ...VIETNAMESE_FONT_FALLBACK.map((f) => (f.includes(" ") ? `"${f}"` : f))].join(", ");
}
