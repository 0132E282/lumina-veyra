import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Profile = { slot: string; name: string; connected: boolean };
type ComposerDiagnostic = { page: boolean; identity: boolean; editor: boolean; author: boolean; options: string[] };
const optionNames: Record<string, string> = { audience: 'Đối tượng', ai: 'Nhãn AI', groups: 'Chia sẻ nhóm', monetization: 'Kiếm tiền', story: 'Chia sẻ tin', boost: 'Quảng bá', schedule: 'Lên lịch' };

export function FacebookProfileHandoff({ slot, onChange, message, hasMedia, children, showPersonalPublish = true, actionTarget }: { actionTarget: HTMLElement | null; slot: string; onChange: (slot: string) => void; message: string; hasMedia: boolean; children?: ReactNode; showPersonalPublish?: boolean }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [posting, setPosting] = useState(false);
  const [postStatus, setPostStatus] = useState('');
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnostic, setDiagnostic] = useState<ComposerDiagnostic | null>(null);
  const [diagnosticError, setDiagnosticError] = useState('');

  useEffect(() => {
    let active = true;
    const read = () => void invoke<Profile[]>('messenger_personal_accounts').then((items) => {
      if (!active) return;
      setProfiles(items.filter((item) => item.connected));
      setError('');
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setError('Không đọc được tài khoản Facebook.');
      setLoading(false);
    });
    read();
    const subscriptions = ['messenger-personal', 'messenger-logout'].map((event) => listen(event, read).catch(() => null));
    return () => { active = false; subscriptions.forEach((item) => void item.then((off) => off?.())); };
  }, []);

  useEffect(() => {
    const subscription = listen<{ slot: string; state: string; message: string }>('facebook-personal-post', (event) => {
      if (event.payload.slot !== slot) return;
      setPosting(false);
      setPostStatus(event.payload.message);
    });
    return () => { void subscription.then((off) => off()); };
  }, [slot]);

  useEffect(() => {
    const subscription = listen<{ slot: string; result: ComposerDiagnostic }>('facebook-composer-diagnostic', ({ payload }) => {
      if (payload.slot !== slot) return;
      setDiagnosing(false);
      setDiagnostic(payload.result);
    });
    return () => { void subscription.then((off) => off()); };
  }, [slot]);

  useEffect(() => {
    if (!diagnosing) return;
    const timer = window.setTimeout(() => { setDiagnosing(false); setDiagnosticError('Không nhận được kết quả kiểm tra. Hãy kiểm tra phiên Facebook.'); }, 35_000);
    return () => window.clearTimeout(timer);
  }, [diagnosing]);

  async function diagnose() {
    if (!selected || diagnosing || posting) return;
    setDiagnostic(null);
    setDiagnosticError('');
    setDiagnosing(true);
    try { await invoke('messenger_diagnose_personal', { slot: selected }); }
    catch (reason: unknown) {
      setDiagnosing(false);
      setDiagnosticError(typeof reason === 'string' ? reason : 'Không thể kiểm tra Facebook.');
    }
  }

  const selected = profiles.some((profile) => profile.slot === slot) ? slot : '';
  async function publish() {
    if (!selected || posting || hasMedia || !message.trim()) return;
    setPosting(true);
    setPostStatus('Đang mở Facebook và kiểm tra tài khoản…');
    try {
      await invoke('messenger_publish_personal', { slot: selected, message });
    } catch (reason: unknown) {
      setPosting(false);
      setPostStatus(typeof reason === 'string' ? reason : 'Không thể bắt đầu đăng bài.');
    }
  }
  async function allowRetry() {
    if (!selected || posting || !window.confirm('Bạn đã kiểm tra Facebook và xác nhận bài này chưa được đăng? Thử lại khi bài đã đăng có thể tạo bài trùng.')) return;
    setPosting(true);
    try {
      await invoke('messenger_personal_post_ack', { slot: selected, message });
      setPostStatus('Đã cho phép thử lại. Bài chưa được gửi lại.');
    } catch (reason: unknown) {
      setPostStatus(typeof reason === 'string' ? reason : 'Không thể cho phép thử lại.');
    } finally { setPosting(false); }
  }

  return <section className="grid gap-2" aria-label="Tài khoản đăng Facebook cá nhân">
    <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Tài khoản Facebook
      <Select value={selected} onChange={(event) => { setError(''); setPostStatus(''); setDiagnostic(null); setDiagnosticError(''); onChange(event.target.value); }} disabled={loading || profiles.length === 0 || posting || diagnosing}>
        <option value="">{loading ? 'Đang tải tài khoản…' : profiles.length ? 'Chọn tài khoản' : 'Chưa có tài khoản đang đăng nhập'}</option>
        {profiles.map((profile) => <option key={profile.slot} value={profile.slot}>{profile.name || 'Facebook cá nhân'}</option>)}
      </Select>
    </label>
    {children}
    {error && <p role="alert" className={ui.settingsError}>{error}</p>}
    {showPersonalPublish && <p className={ui.hint}>Đăng tự động bằng trình duyệt Lumina của tài khoản đã chọn.</p>}
    {showPersonalPublish && <button type="button" className={`${ui.btnSecondary} w-fit`} disabled={!selected || posting || diagnosing} onClick={() => void diagnose()}>
      {diagnosing ? 'Đang kiểm tra…' : 'Kiểm tra cửa sổ soạn bài · Không đăng'}
    </button>}
    {showPersonalPublish && diagnosticError && <p role="alert" className={ui.settingsError}>{diagnosticError}</p>}
    {showPersonalPublish && diagnostic && <div role="status" className={ui.hint}>
      <p>Trang soạn bài: {diagnostic.page ? 'Đã nhận diện' : 'Chưa nhận diện'} · Phiên tài khoản: {diagnostic.identity ? 'Khớp' : 'Chưa xác minh'} · Ô soạn: {diagnostic.editor ? 'Đã nhận diện' : 'Chưa nhận diện'} · Tác giả: {diagnostic.author ? 'Khớp' : 'Chưa xác minh'}</p>
      <p>Tùy chọn nhìn thấy: {diagnostic.options.map((code) => optionNames[code]).filter(Boolean).join(', ') || 'Chưa nhận diện'}. Nhìn thấy chưa xác nhận có quyền hoặc hỗ trợ tự động.</p>
    </div>}
    {showPersonalPublish && hasMedia && <p className={ui.hint}>Ảnh và video cần thêm thủ công trên Facebook; đăng tự động chỉ hỗ trợ văn bản.</p>}
    {postStatus && <p role="status" className={ui.hint}>{showPersonalPublish ? postStatus : `Bài cá nhân: ${postStatus}`}</p>}
    {showPersonalPublish && /(chưa xác định|chưa rõ kết quả)/i.test(postStatus) && <button type="button" className={`${ui.btnSecondary} w-fit`} disabled={posting} onClick={() => void allowRetry()}>Tôi đã kiểm tra Facebook · Cho phép thử lại</button>}
    {showPersonalPublish && actionTarget && createPortal(<button type="button" className={`${ui.btnSecondary} w-fit`} disabled={!selected || posting || diagnosing || hasMedia || !message.trim()} onClick={() => void publish()}>
      {posting ? 'Đang xử lý…' : 'Đăng bài'}
    </button>, actionTarget)}
  </section>;
}
