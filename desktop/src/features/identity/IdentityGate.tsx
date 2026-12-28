import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/features/ai/luminaCli';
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

  return (
    <main className={screen}>
      <img className="size-16" src="/logo.svg" alt="" />
      <h1 className="m-0 text-2xl leading-[1.3] font-bold text-[#101828] dark:text-(--ink)">Lumina Veyra</h1>
      {!status && !error && <p role="status">Đang kiểm tra đăng nhập…</p>}
      {!status && error && (
        <button type="button" className={ui.btnPrimary} onClick={() => void load()}>
          Thử lại
        </button>
      )}
      {status && !status.configured && (
        <p className="m-0 max-w-[460px]" role="alert">
          Chưa cấu hình đăng nhập Google. Hãy đặt <code>GOOGLE_CLIENT_ID</code> và <code>GOOGLE_CLIENT_SECRET</code>{' '}
          (OAuth client loại Desktop) trong tệp <code>.env</code> ở thư mục dự án hoặc trong biến môi trường, rồi mở lại
          ứng dụng.
        </p>
      )}
      {status?.configured && (
        <>
          <p className="m-0">Đăng nhập để sử dụng ứng dụng.</p>
          <button type="button" className={ui.btnPrimary} disabled={busy} onClick={() => void signIn()}>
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
      )}
      {error && (
        <p className="m-0 max-w-[460px] text-[#b42318] dark:text-[#ff9595]" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
