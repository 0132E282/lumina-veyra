import { getCurrentWindow } from '@tauri-apps/api/window';
import { subscribeLuminaEvents } from '@/shared/luminaEvents';
import { requestLuminaCli } from '@/shared/luminaCli';

export type GoogleAccount = { sub: string; email: string; scopes: string[]; fullAccess?: boolean };

export const listGoogleAccounts = () => requestLuminaCli<GoogleAccount[]>('google_accounts', {});

/** Mở trình duyệt hệ thống; tài khoản của AI phải đồng ý hai lần nên chờ lâu. */
export async function connectGoogle() {
  // Trình duyệt trả mã về thì đưa app lên trước, như đăng nhập thư.
  const unsubscribe = subscribeLuminaEvents('mail-google-redirect', () => {
    const view = getCurrentWindow();
    void view
      .unminimize()
      .then(() => view.show())
      .then(() => view.setFocus())
      .catch(() => {});
  });
  try {
    return await requestLuminaCli<GoogleAccount>('google_connect', {}, 420_000);
  } finally {
    unsubscribe();
  }
}

export async function disconnectGoogle(sub: string) {
  await requestLuminaCli('google_disconnect', { sub });
}

/** Bật thêm dịch vụ chỉ đọc; người dùng đồng ý lại trong trình duyệt. */
export async function enableGoogle(sub: string, service: string) {
  await requestLuminaCli('google_enable', { sub, services: [service] }, 420_000);
}

/** Đăng xuất thư thì thu luôn quyền Lịch, Drive của đúng tài khoản đó. */
export async function disconnectGoogleEmail(email: string) {
  const account = (await listGoogleAccounts()).find((item) => item.email.toLowerCase() === email.toLowerCase());
  if (account) await disconnectGoogle(account.sub);
}
