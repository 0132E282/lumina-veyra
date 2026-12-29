import { ui } from '@/components/ui';
import { connectMessengerPage } from '@/features/messenger/Messenger';
import { invoke, listen } from '@/shared/cliBridge';
import { useEffect, useState } from 'react';

type PersonalProfile = {
  slot: string;
  id?: string | null;
  connected: boolean;
  previouslySignedIn?: boolean;
};

// Connect form for the unified inbox dialog. The token only lives in this component's state until submit.
/** Ô giới thiệu đăng nhập cá nhân (dùng chung với form Discord). */
export const connectPersonal =
  'flex flex-col items-start gap-2.5 rounded-[10px] border border-[#e4e7ec] bg-[#f8fafc] px-3.5 py-3 [&>div]:grid [&>div]:min-w-0 [&>div]:gap-0.5 [&>div]:text-[13px] [&>div]:text-[#475467] [&_button]:flex-none [&_strong]:text-sm [&_strong]:text-[#344054]';
/** Dòng gợi ý trong form kết nối (dùng chung với form LinkedIn). */
export const connectHint = 'm-0 mb-1 text-[13px] leading-normal text-[#475467]';

export function MessengerConnectForm({
  onDone,
  onCancel,
  pageOnly = false,
}: {
  pageOnly?: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [showPage, setShowPage] = useState(pageOnly);
  const [reconnectSlot, setReconnectSlot] = useState<string | null>(null);
  const [checkingPersonal, setCheckingPersonal] = useState(false);
  const [pageId, setPageId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A second window can turn out to be an account that is already connected.
  useEffect(() => {
    const off = listen<{ message?: string }>('messenger-personal-error', ({ payload }) =>
      setError(payload?.message ?? 'Không đăng nhập được tài khoản Messenger.'),
    );
    return () => {
      void off.then((stop) => stop());
    };
  }, []);
  async function submit() {
    const id = pageId.trim();
    if (!/^\d{5,30}$/.test(id)) {
      setError('Page ID gồm các chữ số (5-30 ký tự).');
      return;
    }
    if (token.trim().length < 20) {
      setError('Nhập Page Access Token hợp lệ.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await connectMessengerPage(id, token);
      setToken('');
      onDone();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không thể kết nối trang.');
      setBusy(false);
    }
  }
  async function openPersonal(slot?: string) {
    setError('');
    setBusy(true);
    try {
      await invoke('open_messenger_personal', { slot: slot ?? null });
      onDone();
    } catch (failure) {
      setError(
        typeof failure === 'string'
          ? failure
          : failure instanceof Error
            ? failure.message
            : 'Không mở được Trình duyệt Lumina cho Messenger. Hãy chạy ứng dụng desktop.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function selectPersonal() {
    setError('');
    setCheckingPersonal(true);
    try {
      const accounts = await invoke<PersonalProfile[]>('messenger_personal_accounts');
      const recoverable = accounts.filter(
        (account) => !account.connected && (account.previouslySignedIn || (account.id && account.id !== '0')),
      );
      const firstRecoverable = recoverable[0];
      if (firstRecoverable) {
        setReconnectSlot(firstRecoverable.slot);
        return;
      }
      await openPersonal();
    } catch (failure) {
      setError(
        typeof failure === 'string'
          ? failure
          : failure instanceof Error
            ? failure.message
            : 'Không tải được danh sách tài khoản Messenger.',
      );
    } finally {
      setCheckingPersonal(false);
    }
  }
  const close = () => {
    setToken('');
    onCancel();
  };
  const field = 'grid gap-1.5 [&_label]:text-[13px] [&_label]:font-medium [&_label]:text-[#344054]';
  const action = 'inline-flex min-h-10! items-center justify-center px-4! text-sm! font-semibold whitespace-nowrap';
  if (!showPage) {
    return (
      <div className="grid gap-3">
        {reconnectSlot ? (
          <div className="grid gap-2" role="group" aria-label="Tài khoản Facebook cá nhân đã lưu">
            <button
              type="button"
              className={ui.btnPrimary + ' min-h-11! w-full justify-start! text-left!'}
              disabled={busy}
              onClick={() => void openPersonal(reconnectSlot)}
            >
              Kết nối lại
            </button>
            <button
              type="button"
              className={ui.btnSecondary + ' min-h-10! justify-self-start! text-sm!'}
              onClick={() => setReconnectSlot(null)}
            >
              Quay lại
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={ui.btnSecondary + ' min-h-11! w-full justify-start! text-left!'}
              disabled={checkingPersonal || busy}
              onClick={() => void selectPersonal()}
            >
              {checkingPersonal ? 'Đang kiểm tra tài khoản đã lưu…' : 'Facebook cá nhân'}
            </button>
            <button
              type="button"
              className={ui.btnSecondary + ' min-h-11! w-full justify-start! text-left!'}
              disabled={busy || checkingPersonal}
              onClick={() => {
                setError('');
                setReconnectSlot(null);
                setShowPage(true);
              }}
            >
              Facebook Page
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="m-0 text-[13px] text-[#b42318]">
            {error}
          </p>
        )}
        <div className={ui.dialogActions + ' justify-end'}>
          <button type="button" className={ui.btnSecondary + ' ' + action} onClick={onCancel}>
            Đóng
          </button>
        </div>
      </div>
    );
  }
  function renderPageLogin() {
    return (
      <form
        className={
          ui.dialogForm +
          ' gap-4! [&_input]:h-10! [&_input]:flex-none! [&_input]:rounded-lg! [&_input]:border! [&_input]:border-(--line)! [&_input]:bg-white [&_input]:px-3! [&_input]:text-sm! [&_input]:w-full [&_input]:focus:border-[#2850e0]! [&_input]:focus:shadow-[0_0_0_3px_rgba(40,80,224,.16)] [&_input]:focus:outline-none!'
        }
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-1">
          <p className={connectHint + ' mb-0!'}>
            Lấy Page Access Token (quyền <code>pages_messaging</code>) trong Meta for Developers, mục Messenger API
            settings. Token được lưu trong kho khóa của hệ điều hành và không hiển thị lại.
          </p>
        </div>
        <div className={field}>
          <label htmlFor="messenger-form-page-id">Page ID</label>
          <input
            id="messenger-form-page-id"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Ví dụ 1234567890"
            value={pageId}
            disabled={busy}
            onChange={(event) => {
              setPageId(event.target.value);
              setError('');
            }}
          />
        </div>
        <div className={field}>
          <label htmlFor="messenger-form-token">Page Access Token</label>
          <input
            id="messenger-form-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Dán token của Page"
            value={token}
            disabled={busy}
            onChange={(event) => {
              setToken(event.target.value);
              setError('');
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-[#b42318] m-0 text-[13px] leading-snug">
            {error}
          </p>
        )}
        <div className={ui.dialogActions + ' mt-1 justify-end gap-2.5'}>
          <button type="button" className={ui.btnSecondary + ' ' + action} disabled={busy} onClick={close}>
            Đóng
          </button>
          <button
            type="submit"
            className={ui.btnPrimary + ' ' + action + ' disabled:cursor-not-allowed disabled:opacity-45'}
            disabled={busy || !pageId.trim() || !token.trim()}
          >
            {busy ? 'Đang kết nối…' : 'Kết nối'}
          </button>
        </div>
      </form>
    );
  }

  return renderPageLogin();
}
