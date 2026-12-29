import {
  cliAccounts,
  type CliAccountStatus,
  loginProvider,
  type ProviderId,
  sessionKey,
  useAi,
} from '@/features/ai/aiCli';
import { AccountRow } from '@/features/settings/AccountManager';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { ui } from '@/components/ui';
import { appConfig } from '@/shared/config';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

const usagePages = { claude: appConfig.urls.claudeUsage, codex: appConfig.urls.codexUsage };

const accountName = (account: CliAccountStatus, label: string) =>
  account.email ?? (account.id === 'default' ? label : `${label} ${account.id}`);

function detail(account: CliAccountStatus) {
  if (!account.loggedIn) return 'Chưa đăng nhập';
  const plan = account.plan?.replace(/^./, (character) => character.toUpperCase());
  return [plan, account.active ? 'Đang dùng' : 'Đã đăng nhập'].filter(Boolean).join(' · ');
}

/** Các tài khoản Claude Code hoặc Codex trên máy. Tài khoản đang dùng hết hạn mức thì app tự sang tài khoản kế. */
export function CliAccounts({ provider, label, icon }: { provider: ProviderId; label: string; icon: string }) {
  const ai = useAi();
  const [accounts, setAccounts] = useState<CliAccountStatus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<CliAccountStatus[]>) {
    setBusy(true);
    setError('');
    try {
      setAccounts(await task());
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  // Đọc lại khi một lượt đăng nhập kết thúc.
  useEffect(() => {
    void run(() => cliAccounts(provider));
  }, [provider, ai.loggingIn]);
  const signIn = (id: string) =>
    run(async () => {
      await cliAccounts(provider, 'select', id);
      await loginProvider(provider);
      return cliAccounts(provider);
    });
  const add = () =>
    run(async () => {
      await cliAccounts(provider, 'add');
      await loginProvider(provider);
      return cliAccounts(provider);
    });
  function actions(account: CliAccountStatus) {
    if (!account.loggedIn)
      return (
        <button type="button" className={ui.btnSecondary} disabled={busy} onClick={() => void signIn(account.id)}>
          {ai.loggingIn === provider && account.active ? 'Đang chờ…' : 'Đăng nhập'}
        </button>
      );
    const usage = usagePages[provider as keyof typeof usagePages];
    return (
      <>
        {account.active ? (
          <button
            type="button"
            className={ui.btnSecondary}
            onClick={() => void invoke('open_external_link', { url: usage })}
          >
            Xem hạn mức ↗
          </button>
        ) : (
          <button
            type="button"
            className={ui.btnSecondary}
            disabled={busy}
            onClick={() => void run(() => cliAccounts(provider, 'select', account.id))}
          >
            Dùng
          </button>
        )}
        <LogoutButton
          label={
            account.id === 'default'
              ? `Đăng xuất ${label}? IDE và terminal trên máy này cũng đăng xuất.`
              : 'Đăng xuất và gỡ tài khoản này?'
          }
          logout={async () => setAccounts(await cliAccounts(provider, 'logout', account.id))}
        />
      </>
    );
  }
  return (
    <>
      {accounts.map((account) => (
        <AccountRow
          key={account.id}
          icon={icon}
          name={accountName(account, label)}
          detail={detail(account)}
          extra={
            account.active && account.loggedIn ? (
              <small className="text-sm text-(--muted)">
                {ai.requests[sessionKey(provider)] ?? 0} yêu cầu trong phiên ứng dụng này
              </small>
            ) : null
          }
        >
          {actions(account)}
        </AccountRow>
      ))}
      <button type="button" className={ui.btnSecondary + ' mb-3'} disabled={busy} onClick={() => void add()}>
        Thêm tài khoản
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
