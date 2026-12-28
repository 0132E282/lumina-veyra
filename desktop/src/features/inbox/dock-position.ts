// Pure helpers for dragging the small chat windows: clamping and the persisted offset map.
export type Offset = { x: number; y: number };
export type Box = { left: number; top: number; width: number };
export const MIN_VISIBLE = 80; // px of the header that must stay on screen horizontally
export const HEADER_HEIGHT = 48;
export const MAX_SAVED = 50;
export const POS_STORAGE_KEY = 'lumina.dock.pos.v1';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

// `base` is the window box WITHOUT any offset applied.
export function clampOffset(offset: Offset, base: Box, viewport: { width: number; height: number }): Offset {
  const minX = MIN_VISIBLE - (base.left + base.width);
  const maxX = viewport.width - MIN_VISIBLE - base.left;
  const minY = -base.top;
  const maxY = viewport.height - HEADER_HEIGHT - base.top;
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  return { x: clamp(offset.x, minX, maxX), y: clamp(offset.y, minY, maxY) };
}

export type SavedPositions = Record<string, Offset>;

// Insertion order doubles as recency: the oldest entries are dropped first.
export function parsePositions(raw: string | null): SavedPositions {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: SavedPositions = {};
    for (const [key, value] of Object.entries(data)) {
      const v = value as Partial<Offset> | null;
      if (v && finite(v.x) && finite(v.y)) out[key] = { x: v.x, y: v.y };
    }
    return limitPositions(out);
  } catch {
    return {};
  }
}

export function limitPositions(map: SavedPositions, max = MAX_SAVED): SavedPositions {
  const keys = Object.keys(map);
  if (keys.length <= max) return map;
  const out: SavedPositions = {};
  for (const key of keys.slice(keys.length - max)) out[key] = map[key]!;
  return out;
}

// Returns the updated map; a zero offset removes the entry (back to the default spot).
export function withPosition(map: SavedPositions, key: string, offset: Offset | null, max = MAX_SAVED): SavedPositions {
  const { [key]: _old, ...rest } = map;
  if (!offset || (offset.x === 0 && offset.y === 0)) return rest;
  return limitPositions({ ...rest, [key]: offset }, max);
}

export const serializePositions = (map: SavedPositions) => JSON.stringify(limitPositions(map));
