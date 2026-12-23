import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef, useState } from 'react';
import { forgetMessengerPage, loadMessengerAccounts, useMessenger } from '@/features/messenger/Messenger';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { AccountManager, AccountRow } from '@/features/settings/AccountManager';
import { ConversationAvatar } from "@/features/inbox/ConversationAvatar";
import { fetchPersonalSync, startPersonalSync, type PersonalSync } from '@/features/messenger/personalApi';
import { ui } from "@/components/ui";

// Every conversation the Messenger window shows is saved on this device; this button visits all of one account's conversations once to fill in the history.
// Khối gập trong cài đặt: nút ở tiêu đề nhỏ hơn (trước đây do `.zalo-connection-page .settings-fold > summary > button`).
const fold = 'mt-2.5 rounded-xl border border-[#e4e7ec] bg-white px-3.5 open:pb-3 [&>div]:mt-0.5 [&>p]:mt-0.5 [&>summary]:flex [&>summary]:min-h-13 [&>summary]:cursor-pointer [&>summary]:list-none [&>summary]:items-center [&>summary]:justify-between [&>summary]:gap-3 [&>summary::-webkit-details-marker]:hidden [&>summary]:after:order-3 [&>summary]:after:ml-1 [&>summary]:after:text-xs [&>summary]:after:text-[#98a2b3] [&>summary]:after:transition-transform [&>summary]:after:content-["▾"] [&[open]>summary]:after:rotate-180 [&>summary>strong]:flex [&>summary>strong]:min-w-0 [&>summary>strong]:flex-1 [&>summary>strong]:items-center [&>summary>strong]:gap-2 [&>summary>strong]:text-[15px] [&>summary>button]:order-2 [&>summary>button]:min-h-[34px]! [&>summary>button]:flex-none [&>summary>button]:px-3! [&>summary>button]:text-[13px]!';
const note = 'my-3 text-[13px] leading-normal text-[#667085]';

function PersonalSyncPanel({ account }: { account: string }) {
  const [sync, setSync] = useState<PersonalSync | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!sync?.running) return;
    const timer = setInterval(() => { fetchPersonalSync(account).then(setSync).catch(() => {}); }, 1000);
    return () => clearInterval(timer);
  }, [sync?.running, account]);
  const start = () => { setError(null); startPersonalSync(account).then(() => fetchPersonalSync(account)).then(setSync).catch((event) => setError(event instanceof Error ? event.message : 'Không bắt đầu được đồng bộ.')); };
  return <details className={fold} aria-label="Lưu trữ chat cá nhân">
    <summary><strong>Lưu trữ chat cá nhân</strong><button type="button" className={ui.btnSecondary} onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (window.confirm('Đồng bộ toàn bộ chat có thể đánh dấu các cuộc trò chuyện là đã đọc. Tiếp tục?')) start(); }} disabled={sync?.running}>{sync?.running ? `Đang đồng bộ ${sync.done}/${sync.total}…` : 'Đồng bộ toàn bộ chat'}</button></summary>
    <p className={note}>Tin nhắn đã lưu vẫn có trên máy. Đồng bộ thủ công sẽ mở từng cuộc trò chuyện và có thể đánh dấu đã đọc.</p>
    {error && <p className={ui.settingsError} role="alert">{error}</p>}
  </details>;
}

type ApiStatus = { running: boolean; port?: number; token?: string; url?: string };

// Local API for the personal chat list: loopback only, bearer token, off until switched on.
function LocalApiPanel() {
  const [api, setApi] = useState<ApiStatus>({ running: false });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => { invoke<ApiStatus>('messenger_api_status').then(setApi).catch(() => {}); }, []);
  const toggle = () => { setError(null); (api.running ? invoke('messenger_api_stop').then(() => setApi({ running: false })) : invoke<ApiStatus>('messenger_api_start').then(setApi)).catch((event) => setError(typeof event === 'string' ? event : 'Không đổi được trạng thái API.')); };
  const copy = (label: string, text: string) => { void navigator.clipboard.writeText(text).then(() => { setCopied(label); setTimeout(() => setCopied(''), 1500); }); };
  const sample = api.running ? `curl -H "Authorization: Bearer ${api.token}" ${api.url}/v1/messenger/personal/threads` : '';
  return <details className={fold} aria-label="API cục bộ">
    <summary><strong>API cục bộ{api.running && <span className="rounded-full bg-[#ecfdf3] px-2 py-0.5 text-xs font-semibold text-[#067647]">Đang bật</span>}</strong><button type="button" className={api.running ? ui.btnSecondary : ui.btnPrimary} onClick={(event) => { event.preventDefault(); event.stopPropagation(); toggle(); }}>{api.running ? 'Tắt API' : 'Bật API'}</button></summary>
    <p className={note}>Chỉ chạy trên máy này (127.0.0.1), mọi yêu cầu phải có token. Token đổi mỗi lần bật và không được lưu. Hộp thư của app cũng đọc và gửi tin cá nhân qua chính API này, nên app tự bật lại khi cần; cần mở Messenger cá nhân để có dữ liệu.</p>
    {api.running && <div className={note}>
      <p>Địa chỉ: <code>{api.url}</code> · <button type="button" className={ui.btnSecondary} onClick={() => copy('url', api.url ?? '')}>{copied === 'url' ? 'Đã chép' : 'Chép địa chỉ'}</button></p>
      <p>Token: <code>••••••••</code> · <button type="button" className={ui.btnSecondary} onClick={() => copy('token', api.token ?? '')}>{copied === 'token' ? 'Đã chép' : 'Chép token'}</button></p>
      <p>Các tài khoản: <code>GET /v1/messenger/personal/accounts</code>. Mọi đường dẫn dưới đây nhận <code>?account=</code> (mã Facebook hoặc slot); bỏ trống là tài khoản đầu tiên<br />Danh sách chat: <code>GET /v1/messenger/personal/threads</code><br />Tin nhắn một chat: <code>GET /v1/messenger/personal/threads/{'{id}'}/messages</code><br />Thời gian thực mọi kênh: <code>WS /v1/messenger/personal/events</code> (header Authorization). Sự kiện <code>threads</code> (danh sách chat của messenger, zalo, mail, linkedin), <code>message</code> (tin Zalo mới) và <code>messages</code> (chat Messenger cá nhân đang mở); mỗi sự kiện có trường <code>channel</code>, sự kiện Messenger cá nhân có thêm <code>account</code><br />Gửi tin: <code>POST /v1/messenger/personal/threads/{'{id}'}/messages</code> với JSON <code>{'{"text": "..."}'}</code></p>
      <p><button type="button" className={ui.btnSecondary} onClick={() => copy('curl', sample)}>{copied === 'curl' ? 'Đã chép' : 'Chép lệnh curl mẫu'}</button></p>
    </div>}
    {error && <p className={ui.settingsError} role="alert">{error}</p>}
  </details>;
}

export function MessengerConnect({ fanpage = false }: { fanpage?: boolean }) {
  return <>
    <PageConnections standalone={fanpage} />
    {!fanpage && <PersonalConnection />}
  </>;
}

type PersonalProfile = { slot: string; id?: string | null; name: string; avatar?: string; connected: boolean };

function PersonalConnection() {
  const [settingsFor, setSettingsFor] = useState<PersonalProfile | null>(null);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const [profiles, setProfiles] = useState<PersonalProfile[]>([]);
  useEffect(() => {
    let active = true;
    const read = () => {
      const version = ++revision.current;
      void invoke<PersonalProfile[]>('messenger_personal_accounts').then(next => {
        if (active && version === revision.current) setProfiles(next);
      }).catch(() => {});
    };
    read();
    window.addEventListener('focus', read);
    const events = [
      listen('messenger-personal', read),
      listen('messenger-logout', read),
      listen<{ message?: string }>('messenger-personal-error', ({ payload }) => { setPersonalError(payload?.message ?? 'Không đăng nhập được tài khoản Messenger.'); read(); }),
    ];
    return () => { active = false; window.removeEventListener('focus', read); events.forEach(event => void event.then(off => off())); };
  }, []);
  useEffect(() => { if (settingsFor) dialog.current?.showModal(); }, [settingsFor]);
  const close = () => { dialog.current?.close(); setSettingsFor(null); };
  // Without a slot a new account is added (or the one still waiting for its login is shown again).
  const openPersonal = (slot?: string) => { setPersonalError(null); invoke('open_messenger_personal', { slot: slot ?? null }).then(() => { revision.current++; return invoke<PersonalProfile[]>('messenger_personal_accounts'); }).then(setProfiles).catch(failure => setPersonalError(typeof failure === 'string' ? failure : 'Không mở được Trình duyệt Lumina cho Messenger. Hãy chạy ứng dụng desktop.')); };
  return <div>
      <AccountManager service="messenger" title="Messenger cá nhân" addLabel="Thêm hồ sơ web riêng" prefix={<>
        <div className={ui.connectToolbar}><strong>Tài khoản Facebook trên máy</strong><button type="button" className={ui.btnPrimary} onClick={() => openPersonal()}>Thêm tài khoản cá nhân (Trình duyệt Lumina)</button></div>
        {profiles.map(profile => <AccountRow key={profile.slot} label={`Messenger cá nhân ${profile.name || profile.slot}`} avatar={<ConversationAvatar name={profile.name || 'Messenger'} image={profile.avatar} />} name={profile.name || 'Messenger cá nhân'}
          detail={profile.connected ? 'Hộp thư chung · Hồ sơ Trình duyệt Lumina Facebook riêng trên máy' : 'Chưa đăng nhập'}>
          {profile.id && <AccountChatSettings account={'messenger:personal:' + profile.id} name={profile.name || 'Messenger'} />}
          <button type="button" className={ui.btnSecondary} onClick={() => openPersonal(profile.slot)}>{profile.connected ? 'Mở Trình duyệt Lumina' : 'Đăng nhập bằng Trình duyệt Lumina'}</button>
          <button type="button" className={ui.btnSecondary} onClick={() => setSettingsFor(profile)}>Cài đặt</button>
          <LogoutButton label={`Đăng xuất ${profile.name || 'tài khoản này'} và đóng cuộc gọi Messenger trên máy này?`} logout={async () => {
            await invoke('logout_messenger', { id: null, slot: profile.slot });
            revision.current++;
            setProfiles(list => list.filter(item => item.slot !== profile.slot));
            setPersonalError(null);
          }} />
        </AccountRow>)}
        {!profiles.length && <p className={note}>Chưa có tài khoản Messenger cá nhân. Mỗi tài khoản đăng nhập trong một cửa sổ Trình duyệt Lumina và hồ sơ riêng; sau khi đăng nhập Trình duyệt Lumina chạy nền để đọc tin. Tài khoản đã đăng nhập trong cửa sổ cũ của ứng dụng cần đăng nhập lại.</p>}
      </>}>
        {personalError && <p className={ui.settingsError} role="alert">{personalError}</p>}
      </AccountManager>
      {settingsFor && <dialog ref={dialog} className={ui.dialog + " w-[min(550px,94vw)]! [overflow-wrap:anywhere]"} onCancel={close} aria-label="Cài đặt Messenger">
        <h2>Cài đặt Messenger · {settingsFor.name || 'Tài khoản cá nhân'}</h2>
        <PersonalSyncPanel key={settingsFor.slot} account={settingsFor.slot} />
        <LocalApiPanel />
        <div className={ui.dialogActions}><button className={ui.btnSecondary} onClick={close}>Đóng</button></div>
      </dialog>}
  </div>;
}

function PageConnections({ standalone }: { standalone: boolean }) {
  const model = useMessenger();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { void loadMessengerAccounts(); }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  const close = () => setOpen(false);
  return <section className="mb-6">
    <div className={ui.connectToolbar}><strong>Facebook Page · Messenger API</strong><button type="button" className={ui.btnPrimary} onClick={() => setOpen(true)}>{standalone ? 'Thêm tài khoản' : 'Kết nối Page qua API'}</button></div>
    {model.accounts.length === 0
      ? standalone && <div className={ui.connectEmpty}><h2>Chưa có tài khoản</h2></div>
      : model.accounts.map((account) => <article className={ui.accountCard} key={account.id} aria-label={`Fanpage ${account.name}`}>
        <span className={ui.accountAvatar} aria-hidden="true">{Array.from(account.name)[0]?.toUpperCase() ?? 'M'}</span>
        <div className={ui.accountInfo}><strong>{account.name}</strong><span><i className={model.invalid[account.id] ? ui.dotOff : ui.dotOn} aria-hidden="true" />{model.invalid[account.id] ? 'Token không hợp lệ hoặc đã hết hạn' : 'Đã kết nối qua Graph API'}</span><small>Page ID {account.id}</small></div>
        <AccountChatSettings account={'messenger:' + account.id} name={account.name} />
        {confirming === account.id
          ? <span className="ml-auto flex gap-2"><button type="button" className={ui.btnSecondary} onClick={() => setConfirming(null)}>Hủy</button><button type="button" className={ui.btnPrimary} onClick={() => { setConfirming(null); void forgetMessengerPage(account.id); }}>Xóa token</button></span>
          : <button type="button" className={ui.btnSecondary} onClick={() => setConfirming(account.id)}>Gỡ Fanpage</button>}
      </article>)}
    {model.error && <p className={ui.settingsError} role="alert">{model.error}</p>}
    {open && <dialog ref={dialog} className={ui.dialog} aria-labelledby="messenger-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
      <h2 id="messenger-dialog-title">Kết nối Fanpage Messenger</h2>
      <MessengerConnectForm pageOnly onDone={close} onCancel={close} />
    </dialog>}
  </section>;
}
