import { useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { accountNotice, loadNotificationSettings, muteUntil, saveAccountNotice, setMute, type AccountNotice } from '@/features/inbox/notification-settings';
import { Icon } from '@/components/Icon';
import { Select } from "@/components/Select";

// Local Lumina settings, scoped by channel and account.
const event = 'lumina-ai-permission';
const key = (account: string) => 'lumina.ai.account.v1.' + account;
function snapshot(account: string) {
  try { return account ? localStorage.getItem(key(account)) : 'manual-read'; }
  catch { return 'manual-read'; }
}
function policy(value: string | null) {
  // Legacy write permission only covered conversations explicitly enabled.
  return {
    write: value === 'write' || value === 'default-write',
    defaultOn: value === null || value === 'read' || value === 'default-write',
  };
}
export function canWrite(account: string, inherited: boolean) {
  const { write, defaultOn } = policy(snapshot(account));
  return write && (!inherited || defaultOn);
}
function subscribe(update: () => void) {
  window.addEventListener(event, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(event, update);
    window.removeEventListener('storage', update);
  };
}
export function useAccountAI(account: string) {
  return policy(useSyncExternalStore(subscribe, () => snapshot(account)));
}

function AccountAIRules({ account }: { account: string }) {
  const { write, defaultOn } = useAccountAI(account);
  const [error, setError] = useState('');
  function update(enabled: boolean, writable: boolean) {
    try {
      const value = writable ? (enabled ? 'default-write' : 'write') : (enabled ? 'read' : 'manual-read');
      localStorage.setItem(key(account), value);
      window.dispatchEvent(new Event(event));
      setError('');
    } catch { setError('Không lưu được cài đặt AI trên máy.'); }
  }
  return <>
      <label>Bật AI mặc định<input type="checkbox" role="switch" checked={defaultOn}
        onChange={e => update(e.target.checked, write)} /></label>
      <label>Quyền chat của AI
        <Select value={write ? 'write' : 'read'} onChange={e => update(defaultOn, e.target.value === 'write')}>
          <option value="read">Chỉ đọc</option><option value="write">Đọc và viết</option>
        </Select>
      </label>
      <p>{!write ? 'AI không được gửi tin từ tài khoản này.' : defaultOn
        ? 'AI có thể tự trả lời tin mới trong hội thoại đang mở.'
        : 'AI chỉ được gửi tin trong hội thoại bạn đã bật trả lời tự động.'}</p>
      {error && <p role="alert">{error}</p>}
  </>;
}

function AccountNotifications({ account }: { account: string }) {
  const [notice, setNotice] = useState(() => accountNotice(account));
  const scope = JSON.stringify([account]);
  const [muted, setMuted] = useState(() => muteUntil(scope) !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeNotifications(on: boolean) {
    setBusy(true);
    setError('');
    try {
      await setMute(scope, on ? undefined : 0);
      setMuted(!on);
    } catch { setError('Không lưu được tùy chọn thông báo.'); }
    finally { setBusy(false); }
  }
  async function update(patch: AccountNotice) {
    const next = { ...notice, ...patch };
    setBusy(true);
    setError('');
    try {
      await saveAccountNotice(account, next);
      setNotice(next);
    } catch { setError('Không lưu được tùy chọn thông báo.'); }
    finally { setBusy(false); }
  }
  return <>
    <label>Thông báo tin nhắn
      <input type="checkbox" role="switch" checked={!muted} disabled={busy}
        onChange={e => void changeNotifications(e.target.checked)} />
    </label>
    {!muted && <>
      {loadNotificationSettings().doNotDisturb && <p>Không làm phiền đang bật trên toàn ứng dụng.</p>}
      <label>Chuông thông báo
        <Select disabled={busy} value={notice.sound === undefined ? '' : String(notice.sound)}
          onChange={e => void update({ sound: e.target.value ? e.target.value === 'true' : undefined })}>
          <option value="">Theo mặc định</option><option value="true">Bật</option><option value="false">Tắt</option>
        </Select>
      </label>
      <label>Nội dung hiển thị
        <Select disabled={busy} value={notice.preview ?? ''}
          onChange={e => void update({ preview: (e.target.value || undefined) as AccountNotice['preview'] })}>
          <option value="">Theo mặc định</option><option value="sender">Tên người gửi</option>
          <option value="full">Tên và nội dung</option><option value="hidden">Ẩn tất cả</option>
        </Select>
      </label>
    </>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function AccountChatSettings({ account, name }: { account: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="chat-secondary-button agent-config" aria-haspopup="dialog"
      aria-label={'Cài đặt cho ' + name} onClick={() => dialog.current?.showModal()}>
      <Icon name="settings" size={17} />Cài đặt
    </button>
    {createPortal(<dialog ref={dialog} className="key-dialog chat-ai-settings agent-dialog" aria-label="Cài đặt tài khoản">
      <header>
        <div><h2>Cài đặt tài khoản</h2><span>{name}</span></div>
        <button type="button" aria-label="Đóng" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </header>
      <AccountAIRules account={account} />
      <AccountNotifications key={account} account={account} />
    </dialog>, document.body)}
  </>;
}
