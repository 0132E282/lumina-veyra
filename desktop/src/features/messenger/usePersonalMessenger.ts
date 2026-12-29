import {
  fetchPersonalMessages,
  fetchPersonalThreads,
  sendPersonalMessage,
  uploadPersonalFile,
  type PersonalChat,
  type PersonalMessage,
  type PersonalThreads,
} from '@/features/messenger/personalApi';
import { historyKey, mergeHistory, trimCache } from '@/features/messenger/personalHistory';
import { invoke, listen } from '@/shared/cliBridge';
import { isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';

const RETRY_MS = 6_000;
const POLL_MS = 15_000; // safety net only; the native side pushes an event on every change
const same = <Value>(previous: Value, next: Value) => JSON.stringify(previous) === JSON.stringify(next);

/** A signed-in or pending personal account as the native side reports it. One slot owns one window and one cookie store. */
export type PersonalSlot = { slot: string; id?: string | null; name: string; avatar?: string; connected: boolean };
type SlotList = PersonalThreads & { seen: number };
type OpenChat = PersonalChat & { slot: string };
type Outgoing = { slot: string; id: string; text: string; at: number; prior: number; failed: boolean };

function cacheAvatars(cache: Map<string, string>, slot: string, full: PersonalThreads) {
  if (full.account.avatar) cache.set(`${slot}|self`, full.account.avatar);
  for (const thread of full.threads) if (thread.avatar) cache.set(`${slot}|${thread.id}`, thread.avatar);
}

function fetchError(failure: unknown, fallback: string) {
  return failure instanceof Error ? failure.message : fallback;
}

// Personal Messenger state for every account. Lists and chats are read from and written through the app's loopback HTTP API (personalApi.ts);
// every call names its slot, and anything cached (avatars, the open chat, a message being sent) is keyed by the slot so accounts never mix.
export function usePersonalMessenger() {
  const [slots, setSlots] = useState<PersonalSlot[]>([]);
  const [lists, setLists] = useState<Record<string, SlotList>>({});
  const [listStates, setListStates] = useState<Record<string, 'ready' | 'error'>>({});
  const [chat, setChat] = useState<OpenChat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<{ slot: string; id: string } | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  // Messages read from the saved history (or from a chat that was open before), by `slot|thread`. Never shared between slots.
  const [history, setHistory] = useState<Record<string, PersonalMessage[]>>({});
  // 'loading' until the first read of a thread finishes (a failed read counts as finished).
  const [historyState, setHistoryState] = useState<Record<string, 'loading' | 'done'>>({});
  const openRef = useRef<{ slot: string; id: string } | null>(null);

  // Avatars are big, so they are fetched only when a thread has one we do not hold yet. Keys start with the slot.
  const avatars = useRef(new Map<string, string>());
  const session = useRef(0);
  const pullList = useCallback(async (slot: string) => {
    const version = session.current;
    try {
      let next = await fetchPersonalThreads(slot, false);
      if (version !== session.current) return;
      const cache = avatars.current;
      if (
        (next.account.hasAvatar && !cache.has(`${slot}|self`)) ||
        next.threads.some((thread) => thread.hasAvatar && !cache.has(`${slot}|${thread.id}`))
      ) {
        const full = await fetchPersonalThreads(slot, true);
        if (version !== session.current) return;
        cacheAvatars(cache, slot, full);
        next = full;
      }
      const merged: SlotList = {
        account: { ...next.account, avatar: cache.get(`${slot}|self`) },
        threads: next.threads.map((thread) => ({ ...thread, avatar: cache.get(`${slot}|${thread.id}`) })),
        seen: Date.now(),
      };
      setLists((prev) =>
        prev[slot] && same({ ...prev[slot], seen: 0 }, { ...merged, seen: 0 })
          ? { ...prev, [slot]: { ...prev[slot]!, seen: merged.seen } }
          : { ...prev, [slot]: merged },
      );
      setListStates((prev) => (prev[slot] === 'ready' ? prev : { ...prev, [slot]: 'ready' }));
    } catch {
      if (version !== session.current) return;
      setListStates((prev) => (prev[slot] === 'error' ? prev : { ...prev, [slot]: 'error' }));
    }
  }, []);

  const requestId = useRef(0);
  const pullChat = useCallback(async (slot: string, id: string, activate = false) => {
    const current = openRef.current;
    if (current?.slot !== slot || current.id !== id) return;
    const request = ++requestId.current;
    try {
      const next = await fetchPersonalMessages(slot, id, activate);
      if (request !== requestId.current || next.thread.id !== id) return;
      // The native window can still be switching threads. Keep any history already shown.
      if (next.pending && !next.messages.length) return;
      setChat((prev) => (same(prev, { ...next, slot }) ? prev : { ...next, slot }));
      if (next.messages.length) {
        const key = historyKey(slot, id);
        setHistory((prev) => (same(prev[key], next.messages) ? prev : trimCache({ ...prev, [key]: next.messages })));
      }
      setOutgoing((item) =>
        item?.slot === slot &&
        item.id === id &&
        next.messages.filter((message) => message.self && message.text === item.text).length > item.prior
          ? null
          : item,
      );
      setLoading(null);
      setError(null);
    } catch (failure) {
      if (request !== requestId.current) return;
      setLoading(null);
      setError(fetchError(failure, 'Không đọc được hội thoại.'));
    }
  }, []);

  useEffect(() => {
    if (!loading) return;
    // Still nothing after a few seconds: ask the page to open the conversation once more before giving up.
    const retry = setTimeout(() => {
      void pullChat(loading.slot, loading.id, true);
    }, RETRY_MS);
    const timer = setTimeout(() => {
      setLoading(null);
      setError('Messenger chưa trả về nội dung hội thoại. Hãy kiểm tra kết nối.');
    }, POLL_MS);
    return () => {
      clearTimeout(retry);
      clearTimeout(timer);
    };
  }, [loading, pullChat]);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true,
      busy = false,
      again = false;
    const refresh = async () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const known = await invoke<PersonalSlot[]>('messenger_personal_accounts').catch(() => [] as PersonalSlot[]);
        if (!alive) return;
        setSlots((prev) => (same(prev, known) ? prev : known));
        const open = openRef.current;
        await Promise.all([
          ...known.filter((entry) => entry.connected).map((entry) => pullList(entry.slot)),
          open && known.some((entry) => entry.slot === open.slot) ? pullChat(open.slot, open.id) : Promise.resolve(),
        ]);
      } finally {
        busy = false;
      }
      if (again && alive) {
        again = false;
        void refresh();
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, POLL_MS);
    const unlisten = listen('messenger-personal', () => {
      void refresh();
    });
    const failed = listen<{ message?: string }>('messenger-personal-error', (event) => {
      setError(event.payload?.message ?? 'Không thêm được tài khoản Messenger.');
      void refresh();
    });
    const logout = listen<{ slot?: string }>('messenger-logout', (event) => {
      const slot = event.payload?.slot;
      session.current++;
      requestId.current++;
      for (const key of [...avatars.current.keys()])
        if (!slot || key.startsWith(`${slot}|`)) avatars.current.delete(key);
      const mine = (key: string) => !slot || key.startsWith(`${slot}|`);
      const without = <Value>(prev: Record<string, Value>) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => !mine(key)));
      setHistory(without);
      setHistoryState(without);
      setListStates((prev) => {
        if (!slot) return {};
        const { [slot]: _gone, ...rest } = prev;
        return rest;
      });
      if (!slot || openRef.current?.slot === slot) {
        openRef.current = null;
        setChat(null);
        setLoading(null);
        setError(null);
      }
      setOutgoing((item) => (!slot || item?.slot === slot ? null : item));
      setLists((prev) => {
        if (!slot) return {};
        const { [slot]: _gone, ...rest } = prev;
        return rest;
      });
      setSlots((prev) => (slot ? prev.filter((entry) => entry.slot !== slot) : []));
      void refresh();
    });
    return () => {
      alive = false;
      void logout.then((off) => off());
      void failed.then((off) => off());
      clearInterval(timer);
      void unlisten.then((off) => off());
    };
  }, [pullList, pullChat]);

  // Reads what is saved for a thread without opening it in the Messenger page (passive), so a conversation that is not open still shows its history.
  const loadHistory = useCallback(async (slot: string, id: string) => {
    if (!isTauri()) return;
    const key = historyKey(slot, id);
    const version = session.current;
    setHistoryState((prev) => (prev[key] === 'done' ? prev : { ...prev, [key]: 'loading' }));
    try {
      const next = await fetchPersonalMessages(slot, id, false);
      if (version !== session.current || next.thread.id !== id) return;
      if (next.messages.length)
        setHistory((prev) => trimCache({ ...prev, [key]: mergeHistory(prev[key] ?? [], next.messages) }));
    } catch {
      /* The page may not be ready yet: the open chat read fills the thread later. */
    } finally {
      if (version === session.current)
        setHistoryState((prev) => (prev[key] === 'done' ? prev : { ...prev, [key]: 'done' }));
    }
  }, []);

  const open = useCallback(
    async (slot: string, id: string) => {
      openRef.current = { slot, id };
      setChat((prev) => (prev?.slot === slot && prev.thread.id === id ? prev : null));
      setError(null);
      setLoading({ slot, id });
      await pullChat(slot, id, true);
    },
    [pullChat],
  );

  const send = useCallback(
    async (slot: string, id: string, text: string, typing = false, reply?: string) => {
      const body = text.trim();
      if (!body) return false;
      const prior =
        chat?.slot === slot && chat.thread.id === id
          ? chat.messages.filter((message) => message.self && message.text === body).length
          : 0;
      const item: Outgoing = { slot, id, text: body, at: Date.now(), prior, failed: false };
      setOutgoing(item);
      const shown = () => openRef.current?.slot === slot && openRef.current.id === id;
      try {
        if (!navigator.onLine) throw new Error('Mất kết nối mạng. Tin nhắn chưa gửi.');
        await sendPersonalMessage(slot, id, body, typing, reply);
        await pullChat(slot, id);
        setOutgoing((current) => (current === item ? null : current));
        return true;
      } catch (failure) {
        setOutgoing((current) => (current === item ? { ...item, failed: true } : current));
        if (shown()) setError(fetchError(failure, 'Không gửi được tin nhắn.'));
        return false;
      }
    },
    [chat, pullChat],
  );

  const sendFile = useCallback(
    async (slot: string, id: string, file: File) => {
      try {
        await uploadPersonalFile(slot, id, file);
        setTimeout(() => {
          void pullChat(slot, id);
        }, 4000);
        setError(null);
        return true;
      } catch (failure) {
        setError(fetchError(failure, 'Không gửi được tệp.'));
        return false;
      }
    },
    [pullChat],
  );

  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    const known = await invoke<PersonalSlot[]>('messenger_personal_accounts').catch(() => [] as PersonalSlot[]);
    setSlots((prev) => (same(prev, known) ? prev : known));
    await Promise.all(known.filter((entry) => entry.connected).map((entry) => pullList(entry.slot)));
  }, [pullList]);

  return {
    slots,
    lists,
    listStates,
    chat,
    outgoing,
    error,
    loading,
    history,
    historyState,
    loadHistory,
    open,
    send,
    sendFile,
    refresh,
  };
}
