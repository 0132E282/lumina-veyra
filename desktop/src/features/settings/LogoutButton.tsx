import { ui } from '@/components/ui';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function LogoutButton({
  logout,
  disabled,
  label = 'Đăng xuất khỏi máy này?',
}: {
  logout: () => Promise<void>;
  disabled?: boolean;
  label?: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirm) dialog.current?.showModal();
  }, [confirm]);
  function cancel() {
    if (busy) return;
    setError('');
    setConfirm(false);
  }
  async function run() {
    setBusy(true);
    setError('');
    try {
      await logout();
      setConfirm(false);
    } catch (error) {
      setError(typeof error === 'string' ? error : 'Không thể đăng xuất. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }
  const danger = ui.btnSecondary + ' text-[#b42318]! dark:text-[#ff9595]!';
  return (
    <>
      <button type="button" className={danger} disabled={disabled} onClick={() => setConfirm(true)}>
        Đăng xuất
      </button>
      {confirm &&
        createPortal(
          <dialog
            ref={dialog}
            className={ui.dialog + ' mt-[14vh]! mb-auto! w-[min(380px,calc(100%-32px))]! p-6! text-center'}
            aria-labelledby="logout-title"
            aria-describedby="logout-note"
            onCancel={(event) => {
              event.preventDefault();
              cancel();
            }}
          >
            <span
              className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-[#fef3f2] text-[#b42318] dark:bg-[#3b1412]"
              aria-hidden="true"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="m16 17 5-5-5-5" />
                <path d="M21 12H9" />
              </svg>
            </span>
            <h2 id="logout-title" className="mb-1.5!">
              {label}
            </h2>
            <p id="logout-note" className="m-0 mb-5 text-sm leading-normal text-[#667085] dark:text-(--muted)">
              Phiên đã lưu sẽ bị xóa; muốn dùng lại cần đăng nhập lại.
            </p>
            {error && (
              <p role="alert" className="mb-3 rounded-lg bg-[#fef3f2] px-3 py-2 text-left text-sm text-[#b42318]">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                className={ui.btnSecondary + ' min-h-10 justify-center'}
                disabled={busy}
                onClick={cancel}
              >
                Hủy
              </button>
              <button
                type="button"
                className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-[7px] border border-[#d92d20] bg-[#d92d20] px-3 text-base font-[650] text-white hover:bg-[#b42318] disabled:cursor-not-allowed disabled:opacity-60"
                disabled={busy || disabled}
                onClick={run}
              >
                {busy ? 'Đang đăng xuất…' : 'Xác nhận'}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
