import { useState } from 'react';
import { connectLinkedInInBrowser } from '@/features/linkedin/LinkedIn';

// Sign-in happens on linkedin.com in a native window; the app reads the session itself, so nothing is typed or pasted here.
export function LinkedInConnectForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn() {
    if (!agreed) return;
    setBusy(true); setError('');
    try { await connectLinkedInInBrowser(); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể kết nối LinkedIn.'); setBusy(false); }
  }
  return <form className="key-form linkedin-connect-form" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
    <p role="note" className="conversation-chat-dialog-error"><strong>Cảnh báo:</strong> đây là cách kết nối KHÔNG chính thức (dùng cookie phiên đăng nhập trình duyệt), có thể vi phạm điều khoản của LinkedIn và dẫn đến việc tài khoản bị hạn chế hoặc khóa. Chỉ dùng cho tài khoản bạn chấp nhận rủi ro.</p>
    <p className="messenger-connect-hint">Bấm nút bên dưới: cửa sổ LinkedIn mở ra, bạn đăng nhập ở đó và app tự lấy phiên. Mật khẩu chỉ nhập trên linkedin.com, app không đọc. Khi đăng xuất LinkedIn hoặc phiên hết hạn, bạn đăng nhập lại bằng cách này.</p>
    <label className="linkedin-connect-ack"><input type="checkbox" checked={agreed} disabled={busy} onChange={(event) => setAgreed(event.target.checked)} /> Tôi hiểu đây là phương thức không chính thức, có thể vi phạm điều khoản LinkedIn và dẫn đến hạn chế tài khoản, và tôi chấp nhận rủi ro.</label>
    {error && <p role="alert" className="conversation-chat-dialog-error">{error}</p>}
    <div className="key-dialog-actions"><button type="button" className="chat-secondary-button" onClick={onCancel}>Đóng</button><button type="submit" className="button button-primary linkedin-browser-login" disabled={busy || !agreed}>{busy ? 'Đang chờ đăng nhập…' : 'Đăng nhập bằng LinkedIn'}</button></div>
  </form>;
}
