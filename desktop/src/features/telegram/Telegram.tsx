import { isTauri } from '@tauri-apps/api/core';
import { requestLuminaCli } from '@/shared/luminaCli';
import { subscribeLuminaEvents } from '@/shared/luminaEvents';
import { createStore } from '@/store/createStore';
import type { ChannelAccount, ChannelMessage, ChannelThread } from '@/features/inbox/channel';

type Kind = 'personal' | 'bot';
type Slot = { slot: string; kind: Kind; name: string; connected?: boolean; stored?: boolean; attempt?: string };
type Incoming = { threadId: string; id: string; text: string; timestamp: string; self: boolean; sender: string };
type Model = {
  slots: Slot[];
  threads: ChannelThread[];
  messages: Record<string, ChannelMessage[]>;
  prompt: { slot: string; kind: 'code' | 'password' } | null;
  error: string | null;
  busy: string | null;
  open: { slot: string; thread: string } | null;
};
const model = createStore<Model>('telegram', {
  slots: [],
  threads: [],
  messages: {},
  prompt: null,
  error: null,
  busy: null,
  open: null,
});
const patch = (value: Partial<Model>) => model.patch(value);
export const useTelegram = () => model.use();
const key = (account: string, thread: string) => `${account}:${thread}`;
let listening = false;
// The CLI waits up to 60 s for the Telegram worker, so the HTTP request has to outlast it.
const call = <T,>(command: string, args: Record<string, unknown> = {}) =>
  requestLuminaCli(command, args, 90_000) as Promise<T>;
function errorText(error: unknown) {
  return typeof error === 'string' ? error : error instanceof Error ? error.message : 'Không thể sử dụng Telegram.';
}
function channelAccount(slot: Slot): ChannelAccount {
  return { id: slot.slot, name: slot.name, connected: !!slot.connected };
}
export function accounts(): ChannelAccount[] {
  return model.get().slots.map(channelAccount);
}
type WorkerEvent = {
  slot: string;
  attempt: string;
  data: { event: string; kind?: 'code' | 'password'; message?: string; profile?: { name?: string } };
};
function stopSlot(slot: string, attempt: string, data: WorkerEvent['data'], current: Model) {
  const entry = current.slots.find((x) => x.slot === slot);
  patch({
    slots: current.slots
      .filter((x) => x.slot !== slot || x.stored)
      .map((x) => (x.slot === slot ? { ...x, connected: false } : x)),
    prompt: null,
    busy: null,
    error: data.event === 'error' ? data.message || 'Không kết nối được Telegram.' : current.error,
  });
  if (entry) void call('telegram_close', { slot, attempt }).catch(() => {});
}

function isCurrentAttempt(slots: Slot[], slot: string, attempt: string) {
  return slots.some((item) => item.slot === slot && item.attempt === attempt);
}

function onWorkerEvent({ slot, data, attempt }: WorkerEvent) {
  const current = model.get();
  if (!isCurrentAttempt(current.slots, slot, attempt)) return;
  if (data.event === 'auth_prompt' && data.kind) patch({ prompt: { slot, kind: data.kind } });
  else if (data.event === 'connected') {
    patch({
      slots: current.slots.map((x) =>
        x.slot === slot ? { ...x, name: data.profile?.name || x.name, connected: true, stored: true } : x,
      ),
      prompt: null,
      busy: null,
      error: null,
    });
    void refreshSlot(slot);
  } else if (data.event === 'error' || data.event === 'stopped') {
    stopSlot(slot, attempt, data, current);
  }
}
// The CLI restarted or dropped events: close every live session instead of showing a state it no longer has.
function onFeedInterrupted() {
  const { slots, busy } = model.get();
  for (const { slot, attempt, connected } of slots)
    if (attempt && (connected || busy === slot)) onWorkerEvent({ slot, attempt, data: { event: 'stopped' } });
}
export async function initTelegram() {
  if (!isTauri()) return;
  if (!listening) {
    listening = true;
    subscribeLuminaEvents('telegram-worker', (event) => onWorkerEvent(event as WorkerEvent), onFeedInterrupted);
  }
  try {
    const saved = await call<Slot[]>('telegram_accounts');
    const current = model.get().slots;
    patch({
      slots: [
        ...saved.map((x) => ({
          ...x,
          stored: true,
          connected: current.find((y) => y.slot === x.slot)?.connected || false,
          attempt: current.find((y) => y.slot === x.slot)?.attempt,
        })),
        ...current.filter((x) => !saved.some((y) => y.slot === x.slot)),
      ],
    });
  } catch (error) {
    patch({ error: errorText(error) });
  }
}
export async function connectTelegram(
  kind: Kind,
  values: { apiId?: number; apiHash?: string; phone?: string; token?: string },
  existing?: string,
) {
  const slot = existing || crypto.randomUUID().replaceAll('-', '');
  const attempt = crypto.randomUUID().replaceAll('-', '');
  const old = model.get().slots;
  const slots = old.some((x) => x.slot === slot)
    ? old.map((x) => (x.slot === slot ? { ...x, attempt } : x))
    : [...old, { slot, kind, name: kind === 'bot' ? 'Telegram bot' : 'Telegram cá nhân', connected: false, attempt }];
  patch({ slots, busy: slot, error: null, prompt: null });
  try {
    await call('telegram_open', {
      slot,
      attempt,
      kind,
      apiId: values.apiId ?? null,
      apiHash: values.apiHash ?? null,
      phone: values.phone ?? null,
      token: values.token ?? null,
      restore: !!existing,
    });
  } catch (error) {
    if (isCurrentAttempt(model.get().slots, slot, attempt))
      patch({
        busy: null,
        error: errorText(error),
        slots: model.get().slots.filter((x) => x.slot !== slot || x.stored),
      });
    throw error;
  }
}
export async function authTelegram(slot: string, kind: 'code' | 'password', value: string) {
  const attempt = model.get().slots.find((item) => item.slot === slot)?.attempt;
  if (!attempt) throw new Error('Phiên Telegram đã thay đổi.');
  try {
    await call('telegram_auth_input', { slot, attempt, kind, value });
    const current = model.get();
    if (isCurrentAttempt(current.slots, slot, attempt) && current.prompt?.slot === slot && current.prompt.kind === kind)
      patch({ prompt: null, error: null });
  } catch (error) {
    if (isCurrentAttempt(model.get().slots, slot, attempt)) patch({ error: errorText(error) });
    throw error;
  }
}
function removeSlot(slot: string) {
  const m = model.get();
  patch({
    slots: m.slots.filter((x) => x.slot !== slot),
    threads: m.threads.filter((x) => x.accountId !== slot),
    messages: Object.fromEntries(Object.entries(m.messages).filter(([k]) => !k.startsWith(slot + ':'))),
    prompt: null,
    busy: null,
    open: m.open?.slot === slot ? null : m.open,
  });
}

export async function forgetTelegram(slot: string) {
  patch({ busy: slot, error: null });
  try {
    await call('telegram_forget', { slot });
    removeSlot(slot);
  } catch (error) {
    patch({
      busy: null,
      error: errorText(error),
      slots: model.get().slots.map((item) => (item.slot === slot ? { ...item, connected: false } : item)),
    });
    throw error;
  }
}
function activeAttempt(slot: string, attempt?: string) {
  return (
    !!attempt && model.get().slots.some((item) => item.slot === slot && item.connected && item.attempt === attempt)
  );
}
async function rpc<T>(
  slot: string,
  op: string,
  threadId: string | null = null,
  text: string | null = null,
  expectedAttempt?: string,
) {
  const attempt = expectedAttempt || model.get().slots.find((item) => item.slot === slot && item.connected)?.attempt;
  if (!activeAttempt(slot, attempt)) throw new Error('Phiên Telegram đã thay đổi.');
  return call<T>('telegram_request', { slot, attempt, op, threadId: threadId ?? null, text: text ?? null });
}
const refreshing = new Map<string, Promise<void>>();
export async function refreshSlot(slot: string) {
  const attempt = model.get().slots.find((item) => item.slot === slot && item.connected)?.attempt;
  if (!attempt) return;
  const scope = `${slot}:${attempt}`;
  const existing = refreshing.get(scope);
  if (existing) return existing;
  const run = refreshSlotOnce(slot);
  refreshing.set(scope, run);
  try {
    await run;
  } finally {
    if (refreshing.get(scope) === run) refreshing.delete(scope);
  }
}
async function refreshBotMessages(slot: string, attempt?: string) {
  const updates = await rpc<Incoming[]>(slot, 'updates', null, null, attempt);
  const current = model.get();
  const messages = { ...current.messages };
  for (const item of updates) {
    const k = key(slot, item.threadId);
    const old = messages[k] || [];
    if (!old.some((m) => m.id === item.id)) messages[k] = [...old, { ...item }];
  }
  if (!activeAttempt(slot, attempt)) return false;
  patch({ messages });
  return true;
}

async function refreshSlotOnce(slot: string) {
  const owner = model.get().slots.find((x) => x.slot === slot && x.connected);
  if (!owner) return;
  try {
    if (owner.kind === 'bot') {
      if (!(await refreshBotMessages(slot, owner.attempt))) return;
    }
    const items = await rpc<
      { id: string; name: string; group: boolean; unread?: boolean; timestamp?: number; preview?: string }[]
    >(slot, 'dialogs', null, null, owner.attempt);
    if (!activeAttempt(slot, owner.attempt)) return;
    const threads = items.map((t) => ({
      ...t,
      accountId: slot,
      localAccount: 'telegram:' + slot,
      preview: t.preview || '',
      timestamp: t.timestamp || 0,
    }));
    patch({ threads: [...model.get().threads.filter((t) => t.accountId !== slot), ...threads], error: null });
  } catch (error) {
    if (activeAttempt(slot, owner.attempt)) patch({ error: errorText(error) });
  }
}
export async function openTelegramThread(slot: string, thread: string) {
  patch({ open: { slot, thread } });
  await loadTelegramThread(slot, thread);
}
async function loadTelegramThread(slot: string, thread: string) {
  const owner = model.get().slots.find((x) => x.slot === slot && x.connected);
  if (!owner) return;
  if (owner.kind === 'bot') {
    await refreshSlot(slot);
    return;
  }
  try {
    const rows = await rpc<ChannelMessage[]>(slot, 'messages', thread, null, owner.attempt);
    if (activeAttempt(slot, owner.attempt)) patch({ messages: { ...model.get().messages, [key(slot, thread)]: rows } });
  } catch (error) {
    if (activeAttempt(slot, owner.attempt)) patch({ error: errorText(error) });
  }
}
export async function refreshOpenTelegramThread() {
  const current = model.get().open;
  if (current) await loadTelegramThread(current.slot, current.thread);
}
export async function sendTelegram(slot: string, thread: string, text: string) {
  const initial = model.get().slots.find((x) => x.slot === slot && x.connected);
  if (!initial?.attempt) return false;
  try {
    const sent = await rpc<{ id: string }>(slot, 'send', thread, text, initial.attempt);
    if (!activeAttempt(slot, initial.attempt)) return false;
    const owner = model.get().slots.find((x) => x.slot === slot && x.connected);
    if (owner?.kind === 'personal') await loadTelegramThread(slot, thread);
    else if (owner) {
      const k = key(slot, thread);
      const m = model.get();
      patch({
        messages: {
          ...m.messages,
          [k]: [
            ...(m.messages[k] || []),
            { id: sent.id, sender: 'Bạn', text, timestamp: String(Date.now()), self: true },
          ],
        },
      });
    }
    return true;
  } catch (error) {
    if (activeAttempt(slot, initial.attempt)) patch({ error: errorText(error) });
    return false;
  }
}
