import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function AccountRow({ name, detail, children, icon, extra }: { name: string; detail: string; icon?: string; extra?: ReactNode; children?: ReactNode }) {
  return <article className="zalo-settings-account">
    {icon ? <span className="brand-icon"><img src={'/brand-icons/' + icon} alt="" /></span> : <span className="zalo-settings-avatar" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>}
    <div className="zalo-settings-account-info"><strong>{name}</strong><span>{detail}</span>{extra}</div>
    {children}
  </article>;
}

type WebProfile = { id: string; name: string; loggedOut?: boolean; playwright?: boolean };
function readProfiles(key: string): WebProfile[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    return rows.filter((r: WebProfile) => typeof r?.name === 'string' && /^[a-f0-9]{32}$/.test(r.id));
  } catch { return []; }
}

export function AccountManager({ service, title, children, add, prefix, icon, addLabel = "Thêm tài khoản" }: {
  service: string; title: string; icon?: string; children?: ReactNode; add?: ReactNode; prefix?: ReactNode; addLabel?: string;
}) {
  const key = 'veyra.web.accounts.' + service;
  const [profiles, setProfiles] = useState(() => readProfiles(key));
  const [form, setForm] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (form) input.current?.focus(); }, [form]);
  function store(rows: WebProfile[]) {
    try { localStorage.setItem(key, JSON.stringify(rows)); setProfiles(rows); return true; }
    catch { setError('Không lưu được danh sách hồ sơ trên máy.'); return false; }
  }
  async function open(id: string, playwright = false) {
    setError('');
    try {
      await invoke('open_service_profile', { service, id, playwright });
      if (profiles.some(row => row.id === id && row.loggedOut)) {
        store(profiles.map(row => row.id === id ? { ...row, loggedOut: false } : row));
      }
    }
    catch (e) { setError(typeof e === 'string' ? e : 'Không mở được cửa sổ đăng nhập.'); }
  }
  return <>
    <div className="zalo-connection-toolbar"><strong>Tài khoản {title}</strong>
      <div className="account-actions">{add}
        <button type="button" className="button button-primary" disabled={!isTauri()} onClick={() => setForm(!form)}>{form ? 'Hủy' : addLabel}</button>
      </div>
    </div>
    {form && <form className="account-create" onSubmit={event => {
      event.preventDefault();
      const id = crypto.randomUUID().replaceAll('-', '');
      if (!name.trim() || !store([...profiles, { id, name: name.trim(), playwright: service === 'messenger' }])) return;
      setName(''); setForm(false); void open(id, service === 'messenger');
    }}>
      <label>Tên hồ sơ<input ref={input} value={name} maxLength={64} placeholder="Ví dụ Công việc" onChange={e => setName(e.target.value)} /></label>
      <button type="submit" className="button button-primary" disabled={!name.trim()}>Đăng nhập</button>
      <small>{service === 'messenger' ? 'Mở Chrome bằng Playwright.' : 'Đăng nhập trực tiếp trong cửa sổ riêng.'} Phiên web này chỉ dùng trên trang của dịch vụ.</small>
    </form>}
    {error && <p role="alert" className="zalo-settings-error">{error}</p>}
    {prefix}
    {profiles.map(row => <AccountRow icon={icon} key={row.id} name={row.name} detail={row.loggedOut ? 'Đã đăng xuất' : row.playwright ? 'Hồ sơ Chrome riêng' : 'Hồ sơ web riêng'}>
      <button type="button" className="chat-secondary-button" onClick={() => void open(row.id, row.playwright)}>{row.loggedOut ? 'Đăng nhập' : 'Mở'}</button>
      {service === 'messenger' && !row.loggedOut && <LogoutButton label="Xóa phiên web trên máy này?" logout={async () => {
        await invoke('logout_messenger', { id: row.id });
        store(readProfiles(key).map(item => item.id === row.id ? { ...item, loggedOut: true } : item));
      }} />}
      <button type="button" className="chat-secondary-button" onClick={() => {
        if (window.confirm('Gỡ hồ sơ khỏi danh sách? Hãy đăng xuất trong cửa sổ dịch vụ trước. Dữ liệu phiên web vẫn còn trên máy.')) store(profiles.filter(p => p.id !== row.id));
      }}>Gỡ</button>
    </AccountRow>)}
    {!profiles.length && !prefix && !form && <div className="zalo-connection-empty"><h2>Chưa có tài khoản</h2>{!isTauri() && <p>Mở ứng dụng desktop để quản lý hồ sơ riêng.</p>}</div>}
    {children}
  </>;
}
