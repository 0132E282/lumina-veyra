export function accountsDue(input: {
  ids: string[];
  full: Set<string>;
  loadedAt: Map<string, number>;
  stale: Set<string>;
  now: number;
  ttlMs: number;
}): string[];
export function otherOpenPlan(input: { threadMessages: number; threadLoaded: boolean }): 'none' | 'thread';
export function otherThreadView(input: {
  threadMessages: number;
  threadState?: string;
}): 'content' | 'loading' | 'empty';
export function createPriorityQueue(concurrency: number): {
  enqueue<T>(key: string, task: () => Promise<T>, priority?: 'high' | 'low'): Promise<T>;
  pending(): number;
};
export function accountsToRefresh(input: {
  loaded: string[];
  selected?: string | null;
  known: string[];
  stale: Set<string>;
  loadedAt: Map<string, number>;
  now: number;
  ttlMs: number;
}): string[];
export function shouldLoadOnDemand(input: {
  id: string;
  selected?: string | null;
  inflight: Set<string>;
  loaded: Set<string>;
  stale: Set<string>;
  loadedAt: Map<string, number>;
  now: number;
  ttlMs: number;
}): boolean;
