import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetchPersonalMessages, fetchPersonalThreads, sendPersonalMessage, uploadPersonalFile, callPersonal, type PersonalChat, type PersonalThreads } from '@/features/messenger/personalApi';

const POLL_MS = 15_000; // safety net only; the native side pushes an event on every change
const EMPTY: PersonalThreads = { account: { name: '', hasAvatar: false }, threads: [] };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Personal Messenger state. Everything is read from and written through the app's loopback HTTP API (personalApi.ts).
export function usePersonalMessenger() {
  const [list, setList] = useState<PersonalThreads>(EMPTY);
  const [seen, setSeen] = useState(0);
  const [chat, setChat] = useState<PersonalChat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [outgoing, setOutgoing] = useState<{ id: string; text: string; at: number; prior: number; failed: boolean } | null>(null);
  const openId = useRef<string | null>(null);

  // Avatars are big, so they are fetched only when a thread has one we do not hold yet.
  const avatars = useRef(new Map<string, string>());
  const session = useRef(0);
  const pullList = useCallback(async () => {
    try {
      const version = session.current;
      let next = await fetchPersonalThreads(false);
      if (version !== session.current) return;
      const cache = avatars.current;
      if ((next.account.hasAvatar && !cache.has('self')) || next.threads.some((t) => t.hasAvatar && !cache.has(t.id))) {
        const full = await fetchPersonalThreads(true);
        if (version !== session.current) return;
        if (full.account.avatar) cache.set('self', full.account.avatar);
        for (const t of full.threads) if (t.avatar) cache.set(t.id, t.avatar);
        next = full;
      }
      const merged: PersonalThreads = { account: { ...next.account, avatar: cache.get('self') }, threads: next.threads.map((t) => ({ ...t, avatar: cache.get(t.id) })) };
      setList((prev) => (same(prev, merged) ? prev : merged));
      setSeen(Date.now());
    } catch { /* 503 until the Messenger window is open and signed in */ }
  }, []);

  const requestId = useRef(0);
  const pullChat = useCallback(async (id: string, activate = false) => {
    if (openId.current !== id) return;
    const request = ++requestId.current;
    try {
      const next = await fetchPersonalMessages(id, activate);
      if (request !== requestId.current || next.thread.id !== id) return;
      // The native window can still be switching threads. Keep any history already shown.
      if (next.pending && !next.messages.length) return;
      setChat(prev => same(prev, next) ? prev : next);
      setOutgoing(item => item?.id === id && next.messages.filter(m => m.self && m.text === item.text).length > item.prior ? null : item);
      setLoadingId(null);
      setError(null);
    } catch (e) {
      if (request !== requestId.current) return;
      setLoadingId(null);
      setError(e instanceof Error ? e.message : 'Không đọc được hội thoại.');
    }
  }, []);

  useEffect(() => {
    if (!loadingId) return;
    const timer = setTimeout(() => {
      setLoadingId(null);
      setError('Messenger chưa trả về nội dung hội thoại. Hãy kiểm tra kết nối.');
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [loadingId]);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true, busy = false, again = false;
    const refresh = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try { await Promise.all([pullList(), openId.current ? pullChat(openId.current) : Promise.resolve()]); } finally { busy = false; }
      if (again && alive) { again = false; void refresh(); }
    };
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, POLL_MS);
    const unlisten = listen('messenger-personal', () => { void refresh(); });
    const logout = listen('messenger-logout', () => {
      session.current++;
      requestId.current++;
      openId.current = null;
      avatars.current.clear();
      setList(EMPTY);
      setSeen(0);
      setChat(null);
      setOutgoing(null);
      setLoadingId(null);
      setError(null);
    });
    return () => { alive = false; void logout.then(off => off()); clearInterval(timer); void unlisten.then((off) => off()); };
  }, [pullList, pullChat]);

  const open = useCallback(async (id: string) => {
    openId.current = id;
    setChat(prev => prev?.thread.id === id ? prev : null);
    setError(null);
    setLoadingId(id);
    await pullChat(id, true);
  }, [pullChat]);

  const send = useCallback(async (id: string, text: string, typing = false) => {
    const body = text.trim();
    if (!body) return false;
    const prior = chat?.thread.id === id ? chat.messages.filter(m => m.self && m.text === body).length : 0;
    const item = { id, text: body, at: Date.now(), prior, failed: false };
    setOutgoing(item);
    try {
      if (!navigator.onLine) throw new Error('Mất kết nối mạng. Tin nhắn chưa gửi.');
      await sendPersonalMessage(id, body, typing);
      await pullChat(id);
      setOutgoing(current => current === item ? null : current);
      return true;
    } catch (e) {
      setOutgoing(current => current === item ? { ...item, failed: true } : current);
      if (openId.current === id) setError(e instanceof Error ? e.message : 'Không gửi được tin nhắn.');
      return false;
    }
  }, [chat, pullChat]);

  const sendFile = useCallback(async (id: string, file: File) => {
    try {
      await uploadPersonalFile(id, file);
      setTimeout(() => { void pullChat(id); }, 4000);
      setError(null);
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Không gửi được tệp.'); return false; }
  }, [pullChat]);

  const call = useCallback(async (id: string, kind: 'voice' | 'video') => {
    try { await callPersonal(id, kind); setError(null); return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'Không bắt đầu được cuộc gọi.'); return false; }
  }, []);

  return { account: list.account, threads: list.threads, seen, chat, outgoing, error, loadingId, open, send, sendFile, call, refresh: pullList };
}
