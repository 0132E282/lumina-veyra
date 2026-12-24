import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import {
  accountNotice,
  loadNotificationSettings,
  muteUntil,
  saveAccountNotice,
  setMute,
  type AccountNotice,
} from '@/features/inbox/notification-settings';
import { useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const row =
  'flex flex-wrap items-center justify-between gap-3 border-t border-(--line) px-0 py-3 text-[15px] focus-within:outline-none!';
const note = 'mx-0 mt-1.5 mb-2.5 text-[13px] leading-normal text-(--muted) [overflow-wrap:anywhere]';
const alert =
  'mx-0 mt-1.5 mb-2.5 text-[13px] leading-normal text-[#dc4949] [overflow-wrap:anywhere] dark:text-[#ff9595]';
const toggle =
  "m-0 ml-auto h-6 w-[42px] cursor-pointer appearance-none rounded-[20px] bg-[#98a2b3] p-[3px] before:block before:size-[18px] before:rounded-full before:bg-white before:content-[''] checked:bg-[#155eef] checked:before:translate-x-[18px] disabled:cursor-not-allowed disabled:opacity-55 motion-safe:before:transition-[translate] motion-safe:before:duration-[180ms] motion-safe:before:ease-out";

// Local Lumina settings, scoped by channel and account.
const event = 'lumina-ai-permission';
const key = (account: string) => 'lumina.ai.account.v1.' + account;
function snapshot(account: string) {
  try {
    return account ? localStorage.getItem(key(account)) : 'manual-read';
  } catch {
    return 'manual-read';
  }
}
function policy(value: string | null) {
  // Legacy write permission only covered conversations explicitly enabled.
  return {
    write: value === 'write' || value === 'default-write',
    defaultOn: value === null || value === 'read' || value === 'default-write',
  };
}
export function canWrite(account: string, inherited: boolean) {
  const { write, defaultOn } = policy(snapshot(account));
  return write && (!inherited || defaultOn);
}
function subscribe(update: () => void) {
  window.addEventListener(event, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(event, update);
    window.removeEventListener('storage', update);
  };
}
export function useAccountAI(account: string) {
  return policy(useSyncExternalStore(subscribe, () => snapshot(account)));
}

function AccountAIRules({ account }: { account: string }) {
  const { write, defaultOn } = useAccountAI(account);
  const [error, setError] = useState('');
  function update(enabled: boolean, writable: boolean) {
    try {
      const value = writable ? (enabled ? 'default-write' : 'write') : enabled ? 'read' : 'manual-read';
      localStorage.setItem(key(account), value);
      window.dispatchEvent(new Event(event));
      setError('');
    } catch {
      setError('Không lưu được cài đặt AI trên máy.');
    }
  }
  return (
    <>
      <label className={row}>
        Bật AI mặc định
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={defaultOn}
          onChange={(event) => update(event.target.checked, write)}
        />
      </label>
      <label className={row}>
        Quyền chat của AI
        <Select
          value={write ? 'write' : 'read'}
          onChange={(event) => update(defaultOn, event.target.value === 'write')}
        >
          <option value="read">Chỉ đọc</option>
          <option value="write">Đọc và viết</option>
        </Select>
      </label>
      <p className={note}>
        {!write
          ? 'AI không được gửi tin từ tài khoản này.'
          : defaultOn
            ? 'AI có thể tự trả lời tin mới trong hội thoại đang mở.'
            : 'AI chỉ được gửi tin trong hội thoại bạn đã bật trả lời tự động.'}
      </p>
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function AccountNotifications({ account }: { account: string }) {
  const [notice, setNotice] = useState(() => accountNotice(account));
  const scope = JSON.stringify([account]);
  const [muted, setMuted] = useState(() => muteUntil(scope) !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeNotifications(on: boolean) {
    setBusy(true);
    setError('');
    try {
      await setMute(scope, on ? undefined : 0);
      setMuted(!on);
    } catch {
      setError('Không lưu được tùy chọn thông báo.');
    } finally {
      setBusy(false);
    }
  }
  async function update(patch: AccountNotice) {
    const next = { ...notice, ...patch };
    setBusy(true);
    setError('');
    try {
      await saveAccountNotice(account, next);
      setNotice(next);
    } catch {
      setError('Không lưu được tùy chọn thông báo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label className={row}>
        Thông báo tin nhắn
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={!muted}
          disabled={busy}
          onChange={(event) => void changeNotifications(event.target.checked)}
        />
      </label>
      {!muted && (
        <>
          {loadNotificationSettings().doNotDisturb && (
            <p className={note}>Thông báo tin nhắn đang tắt (không làm phiền) trên toàn ứng dụng.</p>
          )}
          <label className={row}>
            Chuông thông báo
            <Select
              disabled={busy}
              value={notice.sound === undefined ? '' : String(notice.sound)}
              onChange={(event) =>
                void update({ sound: event.target.value ? event.target.value === 'true' : undefined })
              }
            >
              <option value="">Theo mặc định</option>
              <option value="true">Bật</option>
              <option value="false">Tắt</option>
            </Select>
          </label>
          <label className={row}>
            Nội dung hiển thị
            <Select
              disabled={busy}
              value={notice.preview ?? ''}
              onChange={(event) =>
                void update({ preview: (event.target.value || undefined) as AccountNotice['preview'] })
              }
            >
              <option value="">Theo mặc định</option>
              <option value="sender">Tên người gửi</option>
              <option value="full">Tên và nội dung</option>
              <option value="hidden">Ẩn tất cả</option>
            </Select>
          </label>
        </>
      )}
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function AccountChatSettings({ account, name }: { account: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className={ui.btnSecondary + ' inline-flex items-center justify-center gap-1.5 whitespace-nowrap'}
        aria-haspopup="dialog"
        aria-label={'Cài đặt cho ' + name}
        onClick={() => dialog.current?.showModal()}
      >
        <Icon name="settings" size={17} />
        Cài đặt
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={
            ui.dialog +
            ' max-h-[90dvh] w-[min(460px,calc(100vw-32px))]! overflow-auto bg-(--surface)! p-[22px]! text-base text-(--ink) motion-safe:open:animate-[reply-open_180ms_ease-out]'
          }
          aria-label="Cài đặt tài khoản"
        >
          <header className="mb-3 flex items-center justify-between">
            <div className="min-w-0">
              <h2 className="m-0! text-[19px]!">Cài đặt tài khoản</h2>
              <span className="mt-1 block text-sm text-(--muted) [overflow-wrap:anywhere]">{name}</span>
            </div>
            <button
              className="grid min-h-10 w-[34px] cursor-pointer place-items-center border-0 bg-transparent text-[15px]! text-(--muted)!"
              type="button"
              aria-label="Đóng"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          <AccountAIRules account={account} />
          <AccountNotifications key={account} account={account} />
        </dialog>,
        document.body,
      )}
    </>
  );
}
