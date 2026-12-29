import { CliDisconnectButton } from '@/features/settings/CliConnection';
import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/shared/luminaCli';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';

// Đăng nhập Google vào ứng dụng (chỉ định danh). OAuth, token và phiên đều nằm ở Lumina CLI; webview chỉ nhận hồ sơ.
type User = { email: string; name: string; picture: string };
type Status = { user: User | null; configured: boolean };
type Identity = { user: User; signOut: () => Promise<void> };

const IdentityContext = createContext<Identity | null>(null);
/** Null trong chế độ trình duyệt, nơi không có đăng nhập. */
export const useIdentity = () => useContext(IdentityContext);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const readStatus = async () => (await requestLuminaCli('identity_status', {})) as Status;
const screen =
  'flex h-screen flex-col items-center justify-center gap-4 bg-white p-6 text-center text-base leading-normal text-[#475467] dark:bg-(--base) dark:text-(--ink)';
// Nút theo kiểu "Đăng nhập bằng Google": nền trắng, viền mảnh, logo G bốn màu.
const googleButton =
  'inline-flex min-h-12 cursor-pointer items-center justify-center gap-3 rounded-full border border-[#dadce0] bg-white px-7 text-[15px]! font-semibold text-[#1f1f1f] shadow-[0_2px_10px_rgb(16_24_40/.08)] transition-[box-shadow,transform] hover:enabled:-translate-y-px hover:enabled:shadow-[0_6px_18px_rgb(16_24_40/.14)] active:enabled:translate-y-0 disabled:cursor-default disabled:opacity-60 motion-reduce:transition-none motion-reduce:hover:enabled:translate-y-0';

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2.1 5.1-4.4 6.700v5.500h7.100c4.200-3.800 6.600-9.500 6.600-16.200z"
      />
      <path
        fill="#34A853"
        d="M24 46c6 0 10.900-2 14.500-5.300l-7.100-5.500c-2 1.300-4.500 2.100-7.400 2.100-5.700 0-10.500-3.900-12.200-9.100H4.500v5.700C8.100 41.100 15.500 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.800 28.2c-.4-1.3-.7-2.700-.7-4.200s.3-2.9.7-4.2v-5.700H4.500C3 17.1 2 20.4 2 24s1 6.900 2.5 9.900z"
      />
      <path
        fill="#EA4335"
        d="M24 10.700c3.2 0 6.100 1.1 8.400 3.3l6.300-6.3C34.900 4.1 30 2 24 2 15.500 2 8.100 6.900 4.500 14.100l7.3 5.700c1.7-5.2 6.5-9.1 12.2-9.1z"
      />
    </svg>
  );
}

export function IdentityGate({ children }: PropsWithChildren) {
  return isTauri() ? <Gate>{children}</Gate> : children;
}

function Gate({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      setStatus(await readStatus());
    } catch (error) {
      setError(message(error));
    }
  }

  useEffect(() => {
    void load();
    // Đăng nhập/đăng xuất ở cửa sổ khác: đọc lại khi cửa sổ này được chọn.
    const refresh = () =>
      void readStatus().then(setStatus, (error: unknown) => console.error('Không đọc được phiên đăng nhập', error));
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  async function signIn() {
    setBusy(true);
    setError('');
    try {
      // CLI chờ trình duyệt tối đa 3 phút, sau đó còn đổi mã và tải ảnh.
      const user = (await requestLuminaCli('identity_sign_in', {}, 220_000)) as User;
      setStatus({ user, configured: true });
      void getCurrentWindow()
        .setFocus()
        .catch((error: unknown) => console.error('Không đưa được cửa sổ lên trước', error));
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await requestLuminaCli('identity_sign_out', {});
    setStatus((current) => current && { ...current, user: null });
    if (getCurrentWindow().label === 'main')
      await invoke('close_ai_chat_window').catch((error: unknown) =>
        console.error('Không đóng được cửa sổ Chat AI', error),
      );
  }

  if (status?.user)
    return <IdentityContext.Provider value={{ user: status.user, signOut }}>{children}</IdentityContext.Provider>;

  function renderSignInForm() {
    return (
      status?.configured && (
        <>
          <p className="m-0">Đăng nhập để sử dụng ứng dụng.</p>
          <button type="button" className={googleButton} disabled={busy} onClick={() => void signIn()}>
            <GoogleMark />
            {busy ? 'Đang chờ trình duyệt…' : 'Đăng nhập bằng Google'}
          </button>
          {busy && (
            <button
              type="button"
              className={ui.btnSecondary}
              onClick={() =>
                void requestLuminaCli('identity_cancel', {}).catch((error: unknown) => setError(message(error)))
              }
            >
              Hủy
            </button>
          )}
        </>
      )
    );
  }

  function renderLoadingStatus() {
    return (
      <>
        {!status && !error && <p role="status">Đang kiểm tra đăng nhập…</p>}
        {!status && error && (
          <button type="button" className={ui.btnPrimary} onClick={() => void load()}>
            Thử lại
          </button>
        )}
      </>
    );
  }

  return (
    <main className={screen}>
      <img className="size-16" src="/logo.svg" alt="" />
      <h1 className="m-0 text-2xl leading-[1.3] font-bold text-[#101828] dark:text-(--ink)">Veyra AI</h1>
      {renderLoadingStatus()}
      {status && !status.configured && (
        <p className="m-0 max-w-[460px]" role="alert">
          Chưa cấu hình đăng nhập Google. Hãy đặt <code>GOOGLE_CLIENT_ID</code> và <code>GOOGLE_CLIENT_SECRET</code>{' '}
          (OAuth client loại Desktop) trong mục <code>[env]</code> của <code>cli/configs/local.toml</code> hoặc trong
          biến môi trường, rồi khởi động lại CLI và mở lại ứng dụng.
        </p>
      )}
      {renderSignInForm()}
      {error && (
        <p className="m-0 max-w-[460px] text-[#b42318] dark:text-[#ff9595]" role="alert">
          {error}
        </p>
      )}
      <CliDisconnectButton />
    </main>
  );
}
