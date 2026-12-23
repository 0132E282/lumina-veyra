import { useState } from 'react';

export function LogoutButton({ logout, disabled, label = 'Đăng xuất khỏi máy này?' }: {
  logout: () => Promise<void>; disabled?: boolean; label?: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    setBusy(true);
    setError('');
    try { await logout(); setConfirm(false); }
    catch (e) { setError(typeof e === 'string' ? e : 'Không thể đăng xuất. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  }
  return confirm ? <div className="account-actions">
    <span>{label}</span>
    <button type="button" className="chat-secondary-button" disabled={busy} onClick={() => { setError(''); setConfirm(false); }}>Hủy</button>
    <button type="button" className="chat-secondary-button account-logout" disabled={busy || disabled} onClick={run}>{busy ? 'Đang đăng xuất…' : 'Xác nhận đăng xuất'}</button>
    {error && <span role="alert">{error}</span>}
  </div> : <button type="button" className="chat-secondary-button account-logout" disabled={disabled} onClick={() => setConfirm(true)}>Đăng xuất</button>;
}
