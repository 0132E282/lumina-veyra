import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { invoke, listen } from '@/features/ai/cliBridge';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Profile = { slot: string; name: string; connected: boolean };

export function FacebookProfileHandoff({ slot, onChange, message, hasMedia, children, showPersonalPublish = true, actionTarget, accountTarget }: { actionTarget: HTMLElement | null; accountTarget: HTMLElement | null; slot: string; onChange: (slot: string) => void; message: string; hasMedia: boolean; children?: ReactNode; showPersonalPublish?: boolean }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [posting, setPosting] = useState(false);
  const [postStatus, setPostStatus] = useState('');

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

  const selected = profiles.some((profile) => profile.slot === slot) ? slot : '';
  // Tên Trang lưu riêng theo từng tài khoản; để trống nghĩa là đăng lên trang cá nhân.
  const [pageName, setPageName] = useState('');
  const pageKey = 'lumina.publish.page.' + selected;
  useEffect(() => {
    setPageName(selected ? (localStorage.getItem(pageKey) ?? '') : '');
  }, [pageKey, selected]);
  async function publish() {
    if (!selected || posting || hasMedia || !message.trim()) return;
    setPosting(true);
    setPostStatus('Đang mở Facebook và kiểm tra tài khoản…');
    try {
      await invoke('messenger_publish_personal', { slot: selected, message, pageName: pageName.trim() || null });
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
    {accountTarget && createPortal(<label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Tài khoản Facebook
      <Select value={selected} onChange={(event) => { setError(''); setPostStatus(''); onChange(event.target.value); }} disabled={loading || profiles.length === 0 || posting}>
        <option value="">{loading ? 'Đang tải tài khoản…' : profiles.length ? 'Chọn tài khoản' : 'Chưa có tài khoản đang đăng nhập'}</option>
        {profiles.map((profile) => <option key={profile.slot} value={profile.slot}>{profile.name || 'Facebook cá nhân'}</option>)}
      </Select>
    </label>, accountTarget)}
    {showPersonalPublish && accountTarget && selected && createPortal(<label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Đăng bằng Trang (để trống nếu đăng trang cá nhân)
      <input className="min-h-10 rounded-[9px] border border-(--line) bg-(--surface) px-3 text-sm font-normal text-(--ink)" value={pageName} maxLength={100} disabled={posting} placeholder="Nhập đúng tên Trang, ví dụ: Web WL"
        onChange={(event) => { setPageName(event.target.value); setPostStatus(''); localStorage.setItem(pageKey, event.target.value); }} />
    </label>, accountTarget)}
    {children}
    {error && <p role="alert" className={ui.settingsError}>{error}</p>}
    {showPersonalPublish && hasMedia && <p className={ui.hint}>Ảnh và video cần thêm thủ công trên Facebook; đăng tự động chỉ hỗ trợ văn bản.</p>}
    {postStatus && <p role="status" className={ui.hint}>{showPersonalPublish ? postStatus : `Bài cá nhân: ${postStatus}`}</p>}
    {showPersonalPublish && /(chưa xác định|chưa rõ kết quả)/i.test(postStatus) && <button type="button" className={`${ui.btnSecondary} w-fit`} disabled={posting} onClick={() => void allowRetry()}>Tôi đã kiểm tra Facebook · Cho phép thử lại</button>}
    {showPersonalPublish && actionTarget && createPortal(<button type="button" className={`${ui.btnSecondary} w-fit`} disabled={!selected || posting || hasMedia || !message.trim()} onClick={() => void publish()}>
      {posting ? 'Đang xử lý…' : pageName.trim() ? `Đăng lên Trang ${pageName.trim()}` : 'Đăng bài'}
    </button>, actionTarget)}
  </section>;
}
