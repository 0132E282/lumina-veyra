import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { connectMessengerPage } from '@/features/messenger/Messenger';

// Connect form for the unified inbox dialog. The token only lives in this component's state until submit.
export function MessengerConnectForm({ onDone, onCancel, pageOnly = false }: { pageOnly?: boolean; onDone: () => void; onCancel: () => void }) {
  const [pageId, setPageId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    const id = pageId.trim();
    if (!/^\d{5,30}$/.test(id)) { setError('Page ID gồm các chữ số (5-30 ký tự).'); return; }
    if (token.trim().length < 20) { setError('Nhập Page Access Token hợp lệ.'); return; }
    setBusy(true); setError('');
    try {
      await connectMessengerPage(id, token);
      setToken('');
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể kết nối trang.'); setBusy(false); }
  }
  const close = () => { setToken(''); onCancel(); };
  return <form className="key-form messenger-connect-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    {!pageOnly && <section className="messenger-connect-personal" aria-label="Messenger cá nhân">
      <div><strong>Messenger cá nhân</strong><span>Dùng phiên Facebook trên máy. Đăng xuất phiên này sẽ ngắt hộp thư cá nhân.</span></div>
      <button type="button" className="chat-secondary-button" onClick={() => { invoke('open_messenger_personal').catch(e => setError(typeof e === 'string' ? e : 'Không mở được cửa sổ Messenger. Hãy chạy ứng dụng desktop.')); }}>Đăng nhập cá nhân</button>
    </section>}
    <h3 className="messenger-connect-title">Facebook Page · Messenger API</h3>
    <p className="messenger-connect-hint">Lấy Page Access Token (quyền <code>pages_messaging</code>) trong Meta for Developers, mục Messenger API settings. Token được lưu trong kho khóa của hệ điều hành và không hiển thị lại.</p>
    <label htmlFor="messenger-form-page-id">Page ID</label>
    <input id="messenger-form-page-id" inputMode="numeric" autoComplete="off" placeholder="Ví dụ 1234567890" value={pageId} disabled={busy} onChange={(event) => { setPageId(event.target.value); setError(''); }} />
    <label htmlFor="messenger-form-token">Page Access Token</label>
    <input id="messenger-form-token" type="password" autoComplete="off" spellCheck={false} placeholder="Dán token của Page" value={token} disabled={busy} onChange={(event) => { setToken(event.target.value); setError(''); }} />
    {error && <p role="alert" className="conversation-chat-dialog-error">{error}</p>}
    <div className="key-dialog-actions"><button type="button" className="chat-secondary-button" disabled={busy} onClick={close}>Đóng</button><button type="submit" className="button button-primary" disabled={busy || !pageId.trim() || !token.trim()}>{busy ? 'Đang kết nối…' : 'Kết nối'}</button></div>
  </form>;
}
