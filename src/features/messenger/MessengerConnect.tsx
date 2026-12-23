import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { forgetMessengerPage, loadMessengerAccounts, useMessenger } from '@/features/messenger/Messenger';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { AccountManager } from '@/features/settings/AccountManager';
import { ConversationAvatar } from "@/features/inbox/ConversationAvatar";
import { fetchPersonalSync, startPersonalSync, type PersonalSync } from '@/features/messenger/personalApi';

// Every conversation the Messenger window shows is saved on this device; this button visits all of them once to fill in the history.
function PersonalSyncPanel() {
  const [sync, setSync] = useState<PersonalSync | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!sync?.running) return;
    const timer = setInterval(() => { fetchPersonalSync().then(setSync).catch(() => {}); }, 1000);
    return () => clearInterval(timer);
  }, [sync?.running]);
  const start = () => { setError(null); startPersonalSync().then(() => fetchPersonalSync()).then(setSync).catch((e) => setError(e instanceof Error ? e.message : 'Không bắt đầu được đồng bộ.')); };
  return <details className="settings-fold" aria-label="Lưu trữ chat cá nhân">
    <summary><strong>Lưu trữ chat cá nhân</strong><button type="button" className="chat-secondary-button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (window.confirm('Đồng bộ toàn bộ chat có thể đánh dấu các cuộc trò chuyện là đã đọc. Tiếp tục?')) start(); }} disabled={sync?.running}>{sync?.running ? `Đang đồng bộ ${sync.done}/${sync.total}…` : 'Đồng bộ toàn bộ chat'}</button></summary>
    <p className="zalo-settings-session-note">Tin nhắn đã lưu vẫn có trên máy. Đồng bộ thủ công sẽ mở từng cuộc trò chuyện và có thể đánh dấu đã đọc.</p>
    {error && <p className="zalo-settings-error" role="alert">{error}</p>}
  </details>;
}

type ApiStatus = { running: boolean; port?: number; token?: string; url?: string };

// Local API for the personal chat list: loopback only, bearer token, off until switched on.
function LocalApiPanel() {
  const [api, setApi] = useState<ApiStatus>({ running: false });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => { invoke<ApiStatus>('messenger_api_status').then(setApi).catch(() => {}); }, []);
  const toggle = () => { setError(null); (api.running ? invoke('messenger_api_stop').then(() => setApi({ running: false })) : invoke<ApiStatus>('messenger_api_start').then(setApi)).catch((e) => setError(typeof e === 'string' ? e : 'Không đổi được trạng thái API.')); };
  const copy = (label: string, text: string) => { void navigator.clipboard.writeText(text).then(() => { setCopied(label); setTimeout(() => setCopied(''), 1500); }); };
  const sample = api.running ? `curl -H "Authorization: Bearer ${api.token}" ${api.url}/v1/messenger/personal/threads` : '';
  return <details className="settings-fold" aria-label="API cục bộ">
    <summary><strong>API cục bộ{api.running && <span className="settings-fold-badge">Đang bật</span>}</strong><button type="button" className={api.running ? 'chat-secondary-button' : 'button button-primary'} onClick={(event) => { event.preventDefault(); event.stopPropagation(); toggle(); }}>{api.running ? 'Tắt API' : 'Bật API'}</button></summary>
    <p className="zalo-settings-session-note">Chỉ chạy trên máy này (127.0.0.1), mọi yêu cầu phải có token. Token đổi mỗi lần bật và không được lưu. Hộp thư của app cũng đọc và gửi tin cá nhân qua chính API này, nên app tự bật lại khi cần; cần mở Messenger cá nhân để có dữ liệu.</p>
    {api.running && <div className="zalo-settings-session-note">
      <p>Địa chỉ: <code>{api.url}</code> · <button type="button" className="chat-secondary-button" onClick={() => copy('url', api.url ?? '')}>{copied === 'url' ? 'Đã chép' : 'Chép địa chỉ'}</button></p>
      <p>Token: <code>••••••••</code> · <button type="button" className="chat-secondary-button" onClick={() => copy('token', api.token ?? '')}>{copied === 'token' ? 'Đã chép' : 'Chép token'}</button></p>
      <p>Danh sách chat: <code>GET /v1/messenger/personal/threads</code><br />Tin nhắn một chat: <code>GET /v1/messenger/personal/threads/{'{id}'}/messages</code><br />Thời gian thực mọi kênh: <code>WS /v1/messenger/personal/events</code> (header Authorization). Sự kiện <code>threads</code> (danh sách chat của messenger, zalo, mail, linkedin), <code>message</code> (tin Zalo mới) và <code>messages</code> (chat Messenger cá nhân đang mở); mỗi sự kiện có trường <code>channel</code><br />Gửi tin: <code>POST /v1/messenger/personal/threads/{'{id}'}/messages</code> với JSON <code>{'{"text": "..."}'}</code></p>
      <p><button type="button" className="chat-secondary-button" onClick={() => copy('curl', sample)}>{copied === 'curl' ? 'Đã chép' : 'Chép lệnh curl mẫu'}</button></p>
    </div>}
    {error && <p className="zalo-settings-error" role="alert">{error}</p>}
  </details>;
}

export function MessengerConnect({ fanpage = false }: { fanpage?: boolean }) {
  return <>
    <PageConnections standalone={fanpage} />
    {!fanpage && <PersonalConnection />}
  </>;
}

function PersonalConnection() {
  const [open, setOpen] = useState(false);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  type PersonalProfile = { id?: string; name: string; avatar?: string; connected: boolean };
  const [profile, setProfile] = useState<PersonalProfile>();
  useEffect(() => {
    let active = true;
    const read = () => {
      const version = ++revision.current;
      void invoke<PersonalProfile | null>('messenger_personal_profile').then(next => {
        if (active && version === revision.current) setProfile(next ?? undefined);
      }).catch(() => {});
    };
    read();
    window.addEventListener('focus', read);
    return () => { active = false; window.removeEventListener('focus', read); };
  }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  const close = () => { dialog.current?.close(); setOpen(false); };
  const openPersonal = () => { setPersonalError(null); invoke('open_messenger_personal').catch(e => setPersonalError(typeof e === 'string' ? e : 'Không mở được cửa sổ Messenger. Hãy chạy ứng dụng desktop.')); };
  return <div>
      <AccountManager service="messenger" title="Messenger cá nhân" addLabel="Thêm hồ sơ web riêng" prefix={
        <article className="zalo-settings-account">
          <ConversationAvatar name={profile?.name || 'Messenger'} image={profile?.avatar} />
          <div className="zalo-settings-account-info"><strong>{profile?.name || 'Messenger cá nhân'}</strong>
            <span>{profile?.connected ? 'Hộp thư chung · Phiên Facebook trên máy' : 'Chưa đăng nhập'}</span>
          </div>
          {profile?.id && <AccountChatSettings account={'messenger:personal:' + profile.id} name={profile.name || 'Messenger'} />}
          {!profile?.connected && <button type="button" className="chat-secondary-button" onClick={openPersonal}>Đăng nhập</button>}
          <button type="button" className="chat-secondary-button" onClick={() => setOpen(true)}>Cài đặt</button>
          {profile && <LogoutButton label="Đăng xuất và đóng cuộc gọi Messenger trên máy này?" logout={async () => {
            await invoke('logout_messenger', { id: null });
            revision.current++;
            setProfile(undefined);
            setPersonalError(null);
          }} />}
        </article>}>
        {personalError && <p className="zalo-settings-error" role="alert">{personalError}</p>}
      </AccountManager>
      {open && <dialog ref={dialog} className="key-dialog messenger-options" onCancel={close} aria-label="Cài đặt Messenger">
        <h2>Cài đặt Messenger</h2>
        <PersonalSyncPanel />
        <LocalApiPanel />
        <div className="key-dialog-actions"><button className="chat-secondary-button" onClick={close}>Đóng</button></div>
      </dialog>}
  </div>;
}

function PageConnections({ standalone }: { standalone: boolean }) {
  const s = useMessenger();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { void loadMessengerAccounts(); }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  const close = () => setOpen(false);
  return <section className="messenger-page-api">
    <div className="zalo-connection-toolbar"><strong>Facebook Page · Messenger API</strong><button type="button" className="button button-primary" onClick={() => setOpen(true)}>{standalone ? 'Thêm tài khoản' : 'Kết nối Page qua API'}</button></div>
    {s.accounts.length === 0
      ? standalone && <div className="zalo-connection-empty"><h2>Chưa có tài khoản</h2></div>
      : s.accounts.map((account) => <article className="zalo-settings-account" key={account.id} aria-label={`Fanpage ${account.name}`}>
        <span className="zalo-settings-avatar" aria-hidden="true">{Array.from(account.name)[0]?.toUpperCase() ?? 'M'}</span>
        <div className="zalo-settings-account-info"><strong>{account.name}</strong><span><i className={s.invalid[account.id] ? '' : 'connected'} aria-hidden="true" />{s.invalid[account.id] ? 'Token không hợp lệ hoặc đã hết hạn' : 'Đã kết nối qua Graph API'}</span><small>Page ID {account.id}</small></div>
        <AccountChatSettings account={'messenger:' + account.id} name={account.name} />
        {confirming === account.id
          ? <span className="messenger-confirm"><button type="button" className="chat-secondary-button" onClick={() => setConfirming(null)}>Hủy</button><button type="button" className="button button-primary" onClick={() => { setConfirming(null); void forgetMessengerPage(account.id); }}>Xóa token</button></span>
          : <button type="button" className="chat-secondary-button" onClick={() => setConfirming(account.id)}>Gỡ Fanpage</button>}
      </article>)}
    {s.error && <p className="zalo-settings-error" role="alert">{s.error}</p>}
    {open && <dialog ref={dialog} className="key-dialog" aria-labelledby="messenger-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
      <h2 id="messenger-dialog-title">Kết nối Fanpage Messenger</h2>
      <MessengerConnectForm pageOnly onDone={close} onCancel={close} />
    </dialog>}
  </section>;
}
