// Mạng xã hội của trợ lý: mỗi mạng đúng một tài khoản của AI; tài khoản của bạn quản lý ở Kết nối.
import { ui } from '@/components/ui';
import { AccountChatSettings, saveAccountAI } from '@/features/inbox/AccountChatSettings';
import { aiKey, policy } from '@/features/inbox/ai-policy';
import { ConfirmAIWrite } from '@/features/inbox/ConfirmAIWrite';
import { saveAccountReadOnly } from '@/features/inbox/read-only';
import { AccountRow } from '@/features/settings/AccountManager';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { appConfig } from '../../shared/config.ts';
import { readIdentities, saveIdentity } from './ai-account';
import { type Network, type NetworkAccount, networks } from './ai-networks';
import { connectGoogle, enableGoogle } from './google-api';
import { GoogleServices } from './GoogleServices';
import { enableWaiting, googleWaiting } from './GoogleWorkspaceAccounts';
import { LogoutButton } from './LogoutButton';
import { type SocialId, socialNetworks } from './social-networks';

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Cho hoặc thu quyền “Đọc và nhắn tin” của đúng một tài khoản. */
function setSending(account: string, allowed: boolean) {
  if (allowed) {
    saveAccountAI(account, true, true);
    saveAccountReadOnly(account, false);
    return;
  }
  saveAccountReadOnly(account, true);
  saveAccountAI(account, policy(localStorage.getItem(aiKey(account))).defaultOn, false);
}

/** Tài khoản đã chỉ định; chưa chỉ định thì hộp thư AI trong cấu hình (nếu đã kết nối). */
function assigned(id: SocialId, rows: NetworkAccount[]) {
  const key = readIdentities(localStorage)[id]?.key;
  return rows.find((row) => row.key === key) ?? rows.find((row) => row.name === appConfig.mail.aiAccount) ?? null;
}

function Picker({
  id,
  network,
  rows,
  onPick,
  onReload,
  onClose,
}: {
  id: SocialId;
  network: Network;
  rows: NetworkAccount[];
  onPick: (account: NetworkAccount) => void;
  onReload: () => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(rows.length === 0);
  const closeLogin = () => {
    onReload();
    setAdding(false);
  };
  return createPortal(
    <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/40 p-4">
      <div
        role="dialog"
        aria-label={'Đăng nhập ' + socialNetworks[id].name + ' cho trợ lý'}
        className="grid w-[min(520px,100%)] gap-2 rounded-2xl border border-(--line) bg-(--surface) p-5 text-(--ink)"
      >
        <h2 className="m-0! text-lg!">{socialNetworks[id].name} của trợ lý</h2>
        {adding ? (
          network.login?.(closeLogin)
        ) : (
          <>
            {rows.map((account) => (
              <button key={account.key} type="button" className={ui.btnSecondary} onClick={() => onPick(account)}>
                {account.name}
              </button>
            ))}
            <button type="button" className={ui.btnPrimary} onClick={() => setAdding(true)}>
              Đăng nhập tài khoản mới
            </button>
          </>
        )}
        <button type="button" className={ui.btnSecondary} onClick={onClose}>
          Đóng
        </button>
      </div>
    </div>,
    document.body,
  );
}

function AccountNetworkRow({ id, network }: { id: SocialId; network: Network }) {
  const [rows, setRows] = useState<NetworkAccount[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState<NetworkAccount | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const load = () =>
    network.list().then(
      (next) => setRows(next),
      (error) => setError(failure(error)),
    );
  useEffect(() => {
    void load();
  }, []);
  const account = assigned(id, rows ?? []);

  function assign(next: NetworkAccount) {
    try {
      const previous = readIdentities(localStorage)[id];
      if (network.grant && previous && previous.key !== next.key) setSending(previous.key, false);
      saveIdentity(id, { key: next.key, name: next.name });
      if (network.grant) setSending(next.key, true);
      setPicking(false);
      setError('');
    } catch {
      setError('Không lưu được tài khoản của trợ lý trên máy.');
    }
  }
  async function consent(message: string, request: () => Promise<unknown>) {
    setPending(message);
    setError('');
    try {
      await request();
      await load();
    } catch (error) {
      setError(failure(error));
    } finally {
      setPending('');
    }
  }
  const signInGoogle = () =>
    consent(googleWaiting, async () => {
      const added = await connectGoogle();
      saveIdentity(id, { key: added.email, name: added.email });
    });
  async function logout(current: NetworkAccount) {
    if (network.grant) setSending(current.key, false);
    await network.logout(current.id);
    const left = await network.list();
    setRows(left);
    // Lệnh đăng xuất của vài kênh chỉ ghi lỗi vào kênh, nên kiểm tra lại danh sách.
    if (left.some((row) => row.key === current.key)) throw 'Chưa đăng xuất được. Hãy thử lại.';
    saveIdentity(id, null);
  }
  const signIn = () => (network.login ? setPicking(true) : void signInGoogle());
  const loginButton = (
    <button type="button" className={ui.btnSecondary} disabled={!!pending || !rows} onClick={signIn}>
      Đăng nhập
    </button>
  );
  function actions() {
    if (!account || account.reconnect) return loginButton;
    return (
      <>
        {network.grant && <AccountChatSettings account={account.key} name={account.name} />}
        {account.scopes && (
          <GoogleServices
            name={account.name}
            scopes={account.scopes}
            fullAccess={account.fullAccess}
            disabled={!!pending}
            onEnable={(service) => void consent(enableWaiting, () => enableGoogle(account.id, service))}
          />
        )}
        <LogoutButton logout={() => logout(account)} />
      </>
    );
  }
  function detail() {
    if (pending) return pending;
    if (!account) return 'Chưa có tài khoản';
    return [account.name, account.detail ?? network.note].filter(Boolean).join(' · ');
  }
  return (
    <>
      <AccountRow name={socialNetworks[id].name} icon={socialNetworks[id].icon} detail={detail()}>
        {actions()}
      </AccountRow>
      {error && <p role="alert">{error}</p>}
      {picking && (
        <Picker
          id={id}
          network={network}
          rows={rows ?? []}
          onPick={(next) => (network.grant ? setAsking(next) : assign(next))}
          onReload={() => void load()}
          onClose={() => setPicking(false)}
        />
      )}
      <ConfirmAIWrite
        name={asking?.name ?? ''}
        open={!!asking}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) assign(asking);
          setAsking(null);
        }}
      />
    </>
  );
}

/** Trợ lý chỉ cần tài khoản Google Workspace; mạng xã hội và sàn mua sắm quản lý ở Kết nối của bạn. */
export function AssistantSocial() {
  return (
    // Card này nằm trong form hồ sơ trợ lý: form đăng nhập bên trong không được lưu hồ sơ.
    <div onSubmit={(event) => event.stopPropagation()}>
      <AccountNetworkRow id="workspace" network={networks.workspace!} />
    </div>
  );
}
