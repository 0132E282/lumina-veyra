import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

type Notice = { title?: string; body: string; sound?: boolean; /** Biểu tượng nền tảng của tin (Zalo, Messenger…). */ icon?: string };

// Only native notifications that passed the mute and duplicate checks can ring.
function chime(audio: AudioContext) {
  for (const [frequency, delay] of [[784, 0], [1046, 0.095]] as const) {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + delay;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.09, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.52);
    tone.connect(gain).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.53);
  }
}

export function showChatNotice(body: string) {
  window.dispatchEvent(new CustomEvent<Notice>('chat-action', { detail: { body } }));
}

export function ChatNotice() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const add = (notice: Notice) => setNotices(list => [...list.slice(-2), notice]);
  const close = (notice: Notice) => setNotices(list => list.filter(item => item !== notice));
  useEffect(() => {
    const action = (event: Event) => add((event as CustomEvent<Notice>).detail);
    window.addEventListener('chat-action', action);
    let audio: AudioContext | undefined;
    let lastRing = -Infinity;
    const unlock = () => {
      if (!window.AudioContext) return;
      try {
        audio ??= new AudioContext();
        if (audio.state === 'suspended') void audio.resume().catch(() => {});
      } catch { /* Notifications still work when audio is unavailable. */ }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    const listener = isTauri() && listen<Notice>('inbox-notification', ({ payload }) => {
      add(payload);
      if (!payload.sound || performance.now() - lastRing < 1000) return;
      unlock();
      if (!audio || audio.state === 'suspended' && !navigator.userActivation?.hasBeenActive) return;
      lastRing = performance.now();
      chime(audio);
    }).catch(() => undefined);
    return () => {
      window.removeEventListener('chat-action', action);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (audio) void audio.close().catch(() => {});
      if (listener) void listener.then(stop => stop?.());
    };
  }, []);
  const notice = notices[0];
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => close(notice), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return notice ? <div className="fixed top-4 right-4 z-[10000] grid justify-items-end gap-2" role="status">
    {notices.map((notice, index) => <div className="flex max-w-[min(360px,90vw)] items-center gap-3.5 rounded-[14px] border border-[#e4e7ec] bg-white px-4 py-3 text-sm [overflow-wrap:anywhere] text-[#1d2939] shadow-[0_8px_26px_#10182824] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)" key={index}>
    {notice.icon && <img src={notice.icon} alt="" className="size-9 flex-none rounded-lg object-contain" />}
    <div>{notice.title && <strong className="mb-1 block">{notice.title}</strong>}<span>{notice.body}</span></div>
    <button className="border-0 bg-transparent text-xl! text-[#475467]!" type="button" aria-label="Đóng thông báo" onClick={() => close(notice)}>×</button>
    </div>)}
  </div> : null;
}
