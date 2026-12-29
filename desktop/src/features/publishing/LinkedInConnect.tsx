import { appConfig } from '../../shared/config.ts';
import { ui } from '@/components/ui';
import { invoke } from '@/shared/cliBridge';
import { errorText } from '@/features/publishing/api';
import { openExternalLink } from '@/shared/external-link';
import { useEffect, useState, useSyncExternalStore } from 'react';

export type LinkedInMember = { id: string; name: string; expiresAt: number };
const TOKEN_PAGE = appConfig.urls.linkedInTokenGenerator;

// Một nguồn chung: ô chọn nơi đăng, nút Đăng và phần tự đăng cùng thấy trạng thái kết nối.
let currentMember: LinkedInMember | null = null;
const listeners = new Set<() => void>();
function setMember(next: LinkedInMember | null) {
  currentMember = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useLinkedInMember() {
  useEffect(() => {
    void invoke<LinkedInMember | null>('publishing_linkedin_account').then((next) => setMember(next ?? null)).catch(() => {});
  }, []);
  return useSyncExternalStore(subscribe, () => currentMember);
}

export function LinkedInConnect() {
  const account = useLinkedInMember();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeConnection(command: string, input?: { token: string }) {
    setBusy(true);
    setError('');
    try {
      setMember((await invoke<LinkedInMember | null>(command, input)) ?? null);
      setToken('');
    } catch (reason: unknown) {
      setError(errorText(reason, 'Không kết nối được LinkedIn.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="grid gap-2 pl-3" aria-label="Tài khoản đăng LinkedIn">
      {account ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className={`${ui.hint} m-0 flex-1`}>
            Đăng bằng {account.name} · mã hết hạn {new Date(account.expiresAt * 1000).toLocaleDateString('vi-VN')}
          </p>
          <button type="button" className={ui.btnSecondary} disabled={busy} onClick={() => void changeConnection('publishing_linkedin_disconnect')}>Ngắt kết nối</button>
        </div>
      ) : (
        <>
          <p className={`${ui.hint} m-0`}>
            Tạo mã truy cập trên trang LinkedIn Developer (chọn quyền openid, profile, w_member_social) rồi dán vào đây.
          </p>
          <a className={`${ui.btnSecondary} inline-flex justify-center no-underline`} href={TOKEN_PAGE} target="_blank" rel="noreferrer" onClick={(event) => openExternalLink(event, TOKEN_PAGE)}>
            Mở trang lấy mã
          </a>
          <div className="flex gap-2">
            <input className={`${ui.input} min-h-10 flex-1`} type="password" autoComplete="off" aria-label="Mã truy cập LinkedIn" placeholder="Dán mã truy cập" value={token} onChange={(event) => setToken(event.target.value)} />
            <button type="button" className={ui.btnSecondary} disabled={busy || !token.trim()} onClick={() => void changeConnection('publishing_linkedin_connect', { token })}>Kết nối</button>
          </div>
        </>
      )}
      {error && <p role="alert" className={ui.settingsError}>{error}</p>}
    </section>
  );
}
