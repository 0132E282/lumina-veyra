export function lastOwn<T extends { self: boolean }>(messages: readonly T[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.self) return message;
  }
  return null;
}

export function countLabels(assigned: Record<string, string[]>) {
  const counts = new Map<string, number>();
  for (const ids of Object.values(assigned)) {
    for (const id of new Set(ids)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

// Keep the original recency order within both groups.
export function pinnedFirst<T>(items: readonly T[], isPinned: (item: T) => boolean) {
  const pinned: T[] = [],
    regular: T[] = [];
  for (const item of items) (isPinned(item) ? pinned : regular).push(item);
  return pinned.concat(regular);
}

// Stable top k. A discarded row already has k better rows, so it can never re-enter.
export function firstRanked<T>(rows: Iterable<T>, limit: number, compare: (left: T, right: T) => number): T[] {
  const best: T[] = [];
  let ranked = false;
  if (limit <= 0) return best;
  for (const row of rows) {
    if (ranked && compare(row, best[limit - 1]!) >= 0) continue;
    best.push(row);
    if (best.length === 2 * limit) {
      best.sort(compare);
      best.length = limit;
      ranked = true;
    }
  }
  return best.sort(compare).slice(0, limit);
}
