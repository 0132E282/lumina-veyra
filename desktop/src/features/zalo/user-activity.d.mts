export const IDLE_BEFORE_PREFETCH_MS: number;
export function touchUserActivity(now?: number): void;
export function activityEpoch(): number;
export function lastUserActivityAt(): number;
export function isUserIdle(lastAt: number, now: number, idleMs?: number): boolean;
export function shouldYieldToUser(startedEpoch: number, currentEpoch: number): boolean;
export function messageAreaState(input: {
  hasConversation: boolean;
  messageCount: number;
  cacheStatus: string;
  historyState?: string;
  restoring?: boolean;
}): 'content' | 'loading' | 'empty';
