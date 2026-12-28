import { invoke } from '@/features/zalo/transport';
import { invoke as cliInvoke, listen } from '@/features/ai/cliBridge';

export const emojis = ['👍', '❤️', '😂', '😮', '😢', '😡'] as const;
export type ReactionScope = { channel: 'messenger' | 'zalo'; account: string; threadId: string; group: boolean };
export type ReactionTarget = ReactionScope & { messageId: string };
type ReactionEvent = {
  type: string;
  requestId?: string;
  actor?: string;
  emoji?: string;
  messageId?: string;
  threadId?: string;
  group?: boolean;
};
const waiting = new Map<string, (ok: boolean) => void>();
const reactions = new Map<string, Map<string, string>>();
const listeners = new Map<string, Set<() => void>>();
export const reactionKey = (reactionTarget: ReactionTarget) =>
  JSON.stringify([
    reactionTarget.channel,
    reactionTarget.account,
    reactionTarget.group,
    reactionTarget.threadId,
    reactionTarget.messageId,
  ]);
export const readReactions = (key: string) => reactions.get(key);
export function subscribeReactions(key: string, fn: () => void) {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) listeners.delete(key);
  };
}

function update(target: ReactionTarget, actor: string, emoji: string) {
  if (emoji && !emojis.some((text) => text === emoji)) return;
  const key = reactionKey(target);
  const next = new Map(reactions.get(key));
  if (emoji) next.set(actor, emoji);
  else next.delete(actor);
  if (next.size) reactions.set(key, next);
  else reactions.delete(key);
  if (reactions.size > 2000) reactions.delete(reactions.keys().next().value!);
  listeners.get(key)?.forEach((fn) => fn());
}

export function receiveReaction(account: string, event: ReactionEvent) {
  const { requestId, threadId, group, messageId, actor, emoji } = event;
  if (requestId) waiting.get(requestId)?.(event.type === 'reaction');
  else if (account && threadId && messageId && actor && emoji !== undefined) {
    update({ channel: 'zalo', account, threadId, group: !!group, messageId }, actor, emoji);
  }
}

export async function react(target: ReactionTarget, emoji: string) {
  const requestId = crypto.randomUUID();
  const unlisten =
    target.channel === 'messenger'
      ? await listen<{ request: string; ok: boolean }>('messenger-reaction', ({ payload }) =>
          waiting.get(payload.request)?.(payload.ok),
        )
      : undefined;
  try {
    const ok = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 10000);
      const finish = (result: boolean) => {
        clearTimeout(timeout);
        resolve(result);
      };
      waiting.set(requestId, finish);
      const send = target.channel === 'messenger' ? cliInvoke : invoke;
      void send(target.channel + '_react', { ...target, emoji, requestId }).catch(() => finish(false));
    });
    if (ok) update(target, 'self', emoji);
    return ok;
  } finally {
    waiting.delete(requestId);
    unlisten?.();
  }
}
