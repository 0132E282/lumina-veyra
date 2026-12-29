import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { muteUntil, setMute } from '@/features/inbox/notification-settings';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const minutes = [15, 30, 60, 480, 1440];

const timeButton =
  'h-10 rounded-[9px] border border-(--line) bg-(--surface) text-sm! text-inherit! hover:bg-(--blue-soft) hover:text-(--blue)!';

function muteScope(scope: string) {
  // Zalo's combined inbox prefixes other accounts' thread IDs with the owner.
  const [account, thread] = JSON.parse(scope) as [string, string];
  const prefix = account.slice(5) + ':';
  return account.startsWith('zalo:') && thread.startsWith(prefix)
    ? JSON.stringify([account, thread.slice(prefix.length)])
    : scope;
}

function muteTitle(until: number | null) {
  if (until === 0) return 'Đã tắt đến khi bật lại';
  if (!until) return 'Tắt thông báo';
  return 'Đã tắt đến ' + new Date(until).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

export function ChatMute({ scope }: { scope: string }) {
  const key = muteScope(scope);
  const dialog = useRef<HTMLDialogElement>(null);
  const [until, update] = useState(() => muteUntil(key));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const muted = until != null;
  const title = muteTitle(until);

  useEffect(() => {
    if (!until) return;
    let timer: number;
    function check() {
      clearTimeout(timer);
      const end = muteUntil(key);
      update(end);
      if (end) timer = window.setTimeout(check, Math.min(2147483647, end - Date.now()));
    }
    check();
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
    };
  }, [key, until]);

  async function save(end?: number) {
    if (end != null && end !== 0 && !(end > Date.now())) {
      setError('Hãy chọn thời điểm trong tương lai.');
      return;
    }
    setBusy(true);
    try {
      await setMute(key, end);
      update(muteUntil(key));
      dialog.current?.close();
    } catch {
      setError('Không lưu được cài đặt thông báo. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={muted ? 'Đang tắt thông báo' : title}
        aria-haspopup="dialog"
        className="data-[muted=true]:bg-(--blue-soft)! data-[muted=true]:text-(--blue)!"
        data-muted={muted}
        onClick={() => {
          setError('');
          dialog.current?.showModal();
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="21"
          height="21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M10 21a2.5 2.5 0 0 0 4 0M12 2v1" />
          <path
            d={
              muted
                ? 'M3 3l18 18M6 6c-1 2 0 7-3 11h14M10 3a6 6 0 0 1 8 6q0 3 1 5'
                : 'M6 9a6 6 0 1 1 12 0q0 5 3 8H3q3-3 3-8Z'
            }
          />
        </svg>
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={ui.dialog + ' inset-0 m-auto max-h-[90dvh] overflow-auto bg-(--surface)! p-5! text-(--ink)'}
          aria-label="Thông báo hội thoại"
        >
          <header className="flex items-center justify-between gap-2.5">
            <h2 className="m-0! text-lg!">Thông báo hội thoại</h2>
            <button
              className="grid size-8 place-items-center border-none bg-none text-(--muted)! hover:bg-(--blue-soft) hover:text-(--blue)!"
              aria-label="Đóng"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          <p className="mx-0 mt-1 mb-4 text-sm text-(--muted)">
            {muted ? title : 'Tạm tắt thông báo tin mới trong Lumina'}
          </p>
          <fieldset className="m-0 grid min-w-0 gap-3.5 border-none p-0" disabled={busy}>
            {muted && (
              <button className={ui.btnPrimary + ' h-10 text-sm!'} onClick={() => void save()}>
                Bật lại thông báo
              </button>
            )}
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(112px,100%),1fr))] gap-2">
              {minutes.map((minutes) => (
                <button className={timeButton} key={minutes} onClick={() => void save(Date.now() + minutes * 60000)}>
                  {minutes < 60 ? minutes + ' phút' : minutes / 60 + ' giờ'}
                </button>
              ))}
              <button className={timeButton} onClick={() => void save(0)}>
                Đến khi bật lại
              </button>
            </div>
            <form
              className="flex flex-wrap items-end justify-between gap-2.5 border-t border-(--line) pt-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                const date = new Date(String(new FormData(event.currentTarget).get('end')));
                void save(date.getTime());
              }}
            >
              <label className="grid min-w-0 flex-1 gap-1.5 text-sm">
                Tùy chỉnh đến
                <input
                  className="h-10 w-full min-w-0 rounded-[9px] border border-(--line) bg-(--surface) px-2 text-sm! text-inherit dark:bg-(--raised) dark:text-(--ink)"
                  name="end"
                  type="datetime-local"
                  required
                />
              </label>
              <button className={ui.btnPrimary + ' h-10 text-sm!'}>Áp dụng</button>
            </form>
          </fieldset>
          {error && (
            <p className="mx-0 mt-3 mb-0 text-sm text-[#e05151]" role="alert">
              {error}
            </p>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
