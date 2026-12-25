import { ui } from '@/components/ui';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useRef, useState } from 'react';

type Service = 'messenger' | 'discord';
type Slot = { slot: string; connected: boolean };

// Source: the slot list and login events come from the native personal browser (`*_personal_accounts`, `*-personal`, `*-personal-error`); Lumina stores nothing here.
const SERVICES: Record<Service, { label: string; open: string; list: string; events: string[]; error: string }> = {
  messenger: {
    label: 'Messenger',
    open: 'open_messenger_personal',
    list: 'messenger_personal_accounts',
    events: ['messenger-personal', 'messenger-logout'],
    error: 'messenger-personal-error',
  },
  discord: {
    label: 'Discord',
    open: 'open_discord_personal',
    list: 'discord_personal_accounts',
    events: ['discord-personal', 'discord-personal-logout'],
    error: 'discord-personal-error',
  },
};

const button = 'min-h-11! px-[18px]! py-2.5! text-base!';

/** Inline replacement for the "add account" dialog of the browser-login channels: shows in the chat area, no modal. */
export function PersonalLoginCard({ service, onClose }: { service: Service; onClose: () => void }) {
  const config = SERVICES[service];
  const [phase, setPhase] = useState<'opening' | 'waiting' | 'connected' | 'error'>('opening');
  const [error, setError] = useState<string | null>(null);
  const slot = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const closed = useRef(false);

  const check = useCallback(async () => {
    if (!slot.current) return;
    const list = await invoke<Slot[]>(config.list).catch(() => [] as Slot[]);
    if (!closed.current && list.some((item) => item.slot === slot.current && item.connected)) setPhase('connected');
  }, [config.list]);

  const open = useCallback(() => {
    setError(null);
    setPhase('opening');
    invoke<string>(config.open, { slot: slot.current })
      .then((id) => {
        slot.current = id;
        if (!closed.current) setPhase((now) => (now === 'connected' ? now : 'waiting'));
        void check();
      })
      .catch((failure) => {
        if (closed.current) return;
        setError(
          typeof failure === 'string'
            ? failure
            : failure instanceof Error
              ? failure.message
              : `Không mở được Trình duyệt Lumina cho ${config.label}. Hãy chạy ứng dụng desktop.`,
        );
        setPhase('error');
      });
  }, [check, config.label, config.open]);

  useEffect(() => {
    closed.current = false;
    heading.current?.focus();
    open();
    const offs = [
      ...config.events.map((name) => listen(name, () => void check())),
      listen<{ message?: string }>(config.error, ({ payload }) => {
        setError(payload?.message ?? `Không đăng nhập được tài khoản ${config.label}.`);
        setPhase('error');
      }),
    ];
    window.addEventListener('focus', check);
    return () => {
      closed.current = true;
      window.removeEventListener('focus', check);
      offs.forEach((off) => void off.then((stop) => stop()));
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const status =
    phase === 'connected'
      ? `Đã kết nối ${config.label}.`
      : phase === 'opening'
        ? 'Đang mở cửa sổ đăng nhập…'
        : phase === 'waiting'
          ? 'Đang chờ đăng nhập…'
          : 'Chưa đăng nhập được.';
  return (
    <section
      className="relative mx-auto my-auto flex w-[min(460px,calc(100%-32px))] flex-col rounded-2xl border border-[#e4e7ec] bg-white p-6 text-center shadow-sm dark:border-[#344054] dark:bg-[#1d2939] [&_h2]:mx-8! [&_h2]:mt-1! [&_h2]:mb-3! [&_h2]:text-[22px]! [&_h2]:leading-[1.35]"
      role="region"
      aria-label={`Kết nối ${config.label}`}
      aria-live="polite"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <h2 ref={heading} tabIndex={-1} className="outline-none">
        Kết nối {config.label}
      </h2>
      <p className="text-base leading-[1.6] text-[#475467] dark:text-[#98a2b3]">
        Đăng nhập trong cửa sổ Trình duyệt Lumina vừa mở. Tài khoản sẽ tự xuất hiện khi đăng nhập xong.
      </p>
      <div
        className="mx-auto my-[18px] flex items-center justify-center gap-3 text-base leading-normal text-[#475467] dark:text-[#98a2b3]"
        role="status"
      >
        {(phase === 'opening' || phase === 'waiting') && (
          <span
            className="size-6 animate-[zalo-spin_1s_linear_infinite] rounded-full border-3 border-[#dbeafe] border-t-[#0068ff] motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        {status}
      </div>
      {error && (
        <p
          className="rounded-lg bg-[#fef3f2] p-2.5 text-left text-base leading-[1.6] text-[#b42318] dark:bg-[#3b1d1a] dark:text-[#fda29b]"
          role="alert"
        >
          {error}
        </p>
      )}
      <div className={ui.dialogActions + ' mt-5'}>
        {phase !== 'connected' && (
          <button type="button" className={`${ui.btnSecondary} ${button}`} onClick={open}>
            Mở lại cửa sổ đăng nhập
          </button>
        )}
        <button
          type="button"
          className={`${phase === 'connected' ? ui.btnPrimary : ui.btnSecondary} ${button}`}
          onClick={onClose}
        >
          {phase === 'connected' ? 'Xong' : 'Hủy'}
        </button>
      </div>
    </section>
  );
}
