import { ui } from '@/components/ui';
import { connectGoogleMail, mailCall } from '@/features/mail/mailStore';
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

const GOOGLE_CLIENT_KEY = 'mail-google-client-id'; // not secret; the secret and the tokens stay in the OS keychain

function rememberClientId(id: string) {
  if (id) {
    try {
      localStorage.setItem(GOOGLE_CLIENT_KEY, id);
    } catch {
      /* Storage is optional. */
    }
  }
}

// Mail sign-in: Google only. The Client ID and secret normally come from the environment (cli/configs/local.toml); otherwise the form asks for them.
export function MailConnectForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [fromEnv, setFromEnv] = useState(false);
  const [clientId, setClientId] = useState(() => localStorage.getItem(GOOGLE_CLIENT_KEY) ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (isTauri())
      void mailCall<boolean>('mail_google_env_configured')
        .then(setFromEnv)
        .catch(() => {});
  }, []);

  function loginProblem(id: string) {
    if (!fromEnv && !id.endsWith('.apps.googleusercontent.com'))
      return 'Client ID có dạng …apps.googleusercontent.com.';
    if (!fromEnv && !clientSecret.trim()) return 'Nhập Client secret.';
    return '';
  }

  async function signIn() {
    const id = fromEnv ? '' : clientId.trim();
    const problem = loginProblem(id);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await connectGoogleMail(id, fromEnv ? '' : clientSecret.trim());
      rememberClientId(id);
      setClientSecret('');
      onDone();
    } catch (error) {
      setError(
        typeof error === 'string' && error
          ? error
          : error instanceof Error && error.message
            ? error.message
            : 'Không đăng nhập được bằng Google.',
      );
      setBusy(false);
    }
  }
  // Closing while the browser is still open stops the wait.
  const close = () => {
    if (busy && isTauri()) void mailCall('mail_google_cancel').catch(() => {});
    setClientSecret('');
    onCancel();
  };
  return (
    <form
      className={ui.dialogForm + ' w-full min-w-0 [&_input]:w-full [&_select]:w-full'}
      onSubmit={(event) => {
        event.preventDefault();
        void signIn();
      }}
    >
      <p className="m-0 text-xs leading-normal text-(--muted)">
        Đăng nhập bằng tài khoản Google ở trình duyệt, không cần nhập mật khẩu. Một lần đồng ý cấp cả thư, Lịch, Drive,
        Tài liệu (Lịch, Drive, Tài liệu thì AI chỉ đọc). Phiên đăng nhập được lưu trong kho khóa của hệ điều hành.
      </p>
      {!fromEnv && (
        <>
          <p className="m-0 text-xs leading-normal text-(--muted)">
            Cần OAuth Client ID loại <strong>Ứng dụng máy tính</strong> tạo trong Google Cloud Console (bật Gmail API,
            thêm email của bạn vào người dùng thử). Có thể đặt sẵn <code>GOOGLE_CLIENT_ID</code> và{' '}
            <code>GOOGLE_CLIENT_SECRET</code> trong <code>cli/configs/local.toml</code>.
          </p>
          <label htmlFor="mail-google-client-id">Client ID</label>
          <input
            id="mail-google-client-id"
            autoComplete="off"
            spellCheck={false}
            placeholder="123…apps.googleusercontent.com"
            value={clientId}
            disabled={busy}
            onChange={(event) => {
              setClientId(event.target.value);
              setError('');
            }}
          />
          <label htmlFor="mail-google-client-secret">Client secret</label>
          <input
            id="mail-google-client-secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={clientSecret}
            disabled={busy}
            onChange={(event) => {
              setClientSecret(event.target.value);
              setError('');
            }}
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-[#b42318]">
          {error}
        </p>
      )}
      <div className={ui.dialogActions}>
        <button type="button" className={ui.btnSecondary} onClick={close}>
          {busy ? 'Hủy' : 'Đóng'}
        </button>
        <button
          type="submit"
          className={ui.btnPrimary}
          disabled={busy || (!fromEnv && (!clientId.trim() || !clientSecret.trim()))}
        >
          {busy ? 'Đang chờ đăng nhập…' : 'Đăng nhập bằng Google'}
        </button>
      </div>
    </form>
  );
}
