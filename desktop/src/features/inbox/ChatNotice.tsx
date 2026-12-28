import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { OPEN_CONVERSATION_EVENT, type OpenConversationTarget } from '@/features/inbox/open-conversation';
import { useEffect, useState, type KeyboardEvent } from 'react';

type Notice = {
  title?: string;
  body: string;
  sound?: boolean;
  /** Biểu tượng nền tảng của tin (Zalo, Messenger…). */ icon?: string;
  /** Ảnh đại diện người gửi (data URL). */ avatar?: string | null;
  /** Hội thoại của tin: bấm thẻ thì mở thẳng hội thoại này. */ target?: OpenConversationTarget | null;
};

// Only native notifications that passed the mute and duplicate checks can ring.
function chime(audio: AudioContext) {
  for (const [frequency, delay] of [
    [784, 0],
    [1046, 0.095],
  ] as const) {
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
  const add = (notice: Notice) => setNotices((list) => [...list.slice(-2), notice]);
  const close = (notice: Notice) => setNotices((list) => list.filter((item) => item !== notice));
  const open = (notice: Notice) => {
    close(notice);
    if (notice.target) window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION_EVENT, { detail: notice.target }));
  };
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
      } catch {
        /* Notifications still work when audio is unavailable. */
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    const listener =
      isTauri() &&
      listen<Notice>('inbox-notification', ({ payload }) => {
        add(payload);
        if (!payload.sound || performance.now() - lastRing < 1000) return;
        unlock();
        if (!audio || (audio.state === 'suspended' && !navigator.userActivation?.hasBeenActive)) return;
        lastRing = performance.now();
        chime(audio);
      }).catch(() => undefined);
    return () => {
      window.removeEventListener('chat-action', action);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (audio) void audio.close().catch(() => {});
      if (listener) void listener.then((stop) => stop?.());
    };
  }, []);
  const notice = notices[0];
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => close(notice), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const quick = (item: Notice) => !item.title && !item.avatar && !item.icon;
  const quickNotices = notices.filter(quick);
  const rich = notices.filter((item) => !quick(item));
  return notice ? (
    <>
      {quickNotices.length > 0 && (
        <div
          className="fixed bottom-6 left-1/2 z-[10000] grid -translate-x-1/2 justify-items-center gap-2"
          role="status"
        >
          {quickNotices.map((item, index) => (
            <div
              className="flex w-fit max-w-[min(360px,92vw)] items-center gap-2 rounded-xl border border-[#e4e7ec] bg-white px-3 py-2 text-[13px] [overflow-wrap:anywhere] text-[#1d2939] shadow-[0_6px_20px_#10182824] dark:border-[#454851] dark:bg-[#2a2c33] dark:text-(--ink) dark:shadow-[0_10px_30px_rgba(0,0,0,.7)]"
              key={index}
            >
              <span className="min-w-0 flex-1">{item.body}</span>
              <button
                className="border-0 bg-transparent text-base! leading-none! text-[#475467]! dark:text-(--ink)!"
                type="button"
                aria-label="Đóng thông báo"
                onClick={() => close(item)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {rich.length > 0 && (
        <div className="fixed top-[76px] right-4 z-[10000] grid justify-items-end gap-2" role="status">
          {rich.map((notice, index) => (
            <div
              {...(notice.target
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `Mở hội thoại ${notice.title ?? ''}`.trim(),
                    onClick: () => open(notice),
                    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
                      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                      event.preventDefault();
                      open(notice);
                    },
                  }
                : {})}
              className={
                (notice.target
                  ? 'cursor-pointer transition-shadow hover:shadow-[0_10px_30px_#10182840] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) '
                  : '') +
                (notice.target?.channel === 'mail' ? 'w-[min(400px,calc(100vw-32px))] ' : 'w-[min(320px,92vw)] ') +
                'flex items-center gap-3.5 rounded-[14px] border border-l-4 border-[#e4e7ec] border-l-(--blue) bg-white px-4 py-3 text-sm [overflow-wrap:anywhere] text-[#1d2939] shadow-[0_8px_26px_#10182824] dark:border-[#454851] dark:border-l-(--blue) dark:bg-[#2a2c33] dark:text-(--ink) dark:shadow-[0_12px_36px_rgba(0,0,0,.75),0_0_0_1px_rgba(255,255,255,.04)]'
              }
              key={index}
            >
              {notice.avatar ? (
                <span className="relative flex-none">
                  <img src={notice.avatar} alt="" className="size-11 rounded-full object-cover" />
                  {notice.icon && (
                    <img
                      src={notice.icon}
                      alt=""
                      className="absolute -right-1 -bottom-1 size-[18px] rounded-md border-2 border-white bg-white object-contain dark:border-(--surface) dark:bg-(--surface)"
                    />
                  )}
                </span>
              ) : (
                notice.icon && <img src={notice.icon} alt="" className="size-9 flex-none rounded-lg object-contain" />
              )}
              <div className="min-w-0 flex-1">
                {notice.title && <strong className="mb-1 block">{notice.title}</strong>}
                <span className="line-clamp-3 block">{notice.body}</span>
              </div>
              <button
                className="border-0 bg-transparent text-xl! text-[#475467]!"
                type="button"
                aria-label="Đóng thông báo"
                onClick={(event) => {
                  event.stopPropagation();
                  close(notice);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  ) : null;
}
