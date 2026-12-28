import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { invoke } from '@/features/ai/cliBridge';
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type Page = { id: string; name: string };

function matchesLocalTime(date: Date, input: string): boolean {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}` === input;
}

function ambiguousLocalTime(date: Date, input: string): boolean {
  return [-120, -90, -60, -30, 30, 60, 90, 120].some((minutes) =>
    matchesLocalTime(new Date(date.getTime() + minutes * 60_000), input));
}

export function FacebookPagePublisher({ actionTarget, message, hasImages = false, hasVideos = false, pageId, onPageChange, mode, wallTime, onScheduleChange }: {
  actionTarget: HTMLElement | null; message: string; hasImages?: boolean; hasVideos?: boolean; pageId: string; onPageChange: (id: string) => void;
  mode: 'now' | 'scheduled'; wallTime: string; onScheduleChange: (mode: 'now' | 'scheduled', wallTime: string) => void;
}) {
  const [pages, setPages] = useState<Page[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [handledRequest, setHandledRequest] = useState('');
  useEffect(() => {
    let active = true;
    if (!isTauri()) { setLoading(false); return () => { active = false; }; }
    void invoke<Page[]>('messenger_accounts').then((items) => {
      if (active) setPages(items);
    }).catch(() => {
      if (active) setStatus('Không đọc được danh sách Page đã kết nối.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const selected = pages.find((page) => page.id === pageId);
  const requestKey = JSON.stringify([pageId, message, mode, mode === 'scheduled' ? wallTime : '']);
  const currentRequest = useRef(requestKey);
  currentRequest.current = requestKey;
  useEffect(() => { setStatus(''); }, [requestKey]);
  async function publish() {
    if (!selected || busy || hasImages || hasVideos || !message.trim() || handledRequest === requestKey) return;
    const at = mode === 'scheduled' ? new Date(wallTime) : null;
    if (at && (!wallTime || !Number.isFinite(at.getTime()) || !matchesLocalTime(at, wallTime) || ambiguousLocalTime(at, wallTime))) {
      setStatus('Giờ đã chọn không tồn tại hoặc bị trùng do thay đổi múi giờ. Hãy chọn giờ khác.');
      return;
    }
    if (at && (at.getTime() < Date.now() + 600_000 || at.getTime() > Date.now() + 75 * 86_400_000)) {
      setStatus('Chọn thời gian cách hiện tại từ 10 phút đến 75 ngày.');
      return;
    }
    const description = at ? `Lên lịch đăng nội dung hiện tại lên Page ${selected.name} lúc ${at.toLocaleString('vi-VN')}?` : `Đăng nội dung hiện tại lên Page ${selected.name}?`;
    if (!window.confirm(description)) return;
    setBusy(true);
    setStatus('');
    try {
      const id = await invoke<string>('facebook_publish_page', { pageId: selected.id, message, scheduledAt: at ? Math.floor(at.getTime() / 1000) : null });
      setHandledRequest(requestKey);
      if (currentRequest.current === requestKey) setStatus(at ? `Facebook đã xác nhận lịch đăng lúc ${at.toLocaleString('vi-VN')}: ${id}` : `Facebook đã nhận bài đăng: ${id}`);
    } catch (error: unknown) {
      const reason = typeof error === 'string' ? error : 'Không đăng được bài lên Page.';
      if (reason.includes('kiểm tra Page trước khi thử lại')) setHandledRequest(requestKey);
      if (currentRequest.current === requestKey) setStatus(reason);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex flex-col gap-3 rounded-[10px] border border-(--line) bg-(--raised) p-3.5 dark:bg-(--surface)" aria-label="Đăng Facebook Page">
      <h2 className="m-0 text-[15px]">Đăng lên Facebook Page</h2>
      <p className={ui.hint}>Chọn Page đã kết nối. Token của Page cần có quyền đăng bài; hiện chỉ hỗ trợ văn bản.</p>
      <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Page Facebook
        <Select value={selected?.id ?? ''} onChange={(event) => { onPageChange(event.target.value); setStatus(''); }} disabled={loading || busy || pages.length === 0}>
          <option value="">{loading ? 'Đang tải Page…' : pages.length ? 'Chọn Page' : 'Chưa có Page đã kết nối'}</option>
          {pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
        </Select>
      </label>
      {pages.length === 0 && !loading && <p className={ui.hint}>Kết nối Page trong phần cài đặt tài khoản trước khi đăng.</p>}
      <fieldset className="m-0 flex flex-wrap gap-4 border-0 p-0" disabled={busy}>
        <legend className={ui.label}>Thời gian đăng</legend>
        <label className="inline-flex items-center gap-2 text-sm"><input type="radio" name={`page-publish-mode-${pageId || 'none'}`} checked={mode === 'now'} onChange={() => { onScheduleChange('now', wallTime); setStatus(''); }} />Đăng ngay</label>
        <label className="inline-flex items-center gap-2 text-sm"><input type="radio" name={`page-publish-mode-${pageId || 'none'}`} checked={mode === 'scheduled'} onChange={() => { onScheduleChange('scheduled', wallTime); setStatus(''); }} />Đăng theo thời gian</label>
      </fieldset>
      {mode === 'scheduled' && <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Ngày và giờ đăng
        <input className="min-h-10 rounded-lg border border-(--line) bg-(--surface) px-3 text-(--ink)" type="datetime-local" value={wallTime} onChange={(event) => { onScheduleChange(mode, event.target.value); setStatus(''); }} disabled={busy} />
        <span className={ui.hint}>Theo múi giờ của thiết bị. Chọn từ 10 phút đến 75 ngày; Facebook lưu lịch và đăng ngay cả khi ứng dụng đóng.</span>
      </label>}
      {hasImages && <p className={ui.hint}>Chưa hỗ trợ gửi ảnh lên Page. Hãy xóa ảnh đã chọn để đăng văn bản qua API.</p>}
      {hasVideos && <p className={ui.hint}>Chưa hỗ trợ gửi video lên Page. Hãy xóa video đã chọn để đăng văn bản qua API.</p>}
      {actionTarget && createPortal(<button type="button" className={`${ui.button} ${ui.btnPrimaryTone}`}
        disabled={!isTauri() || busy || hasImages || hasVideos || !message.trim() || !selected || handledRequest === requestKey || (mode === 'scheduled' && !wallTime)} onClick={() => void publish()}>
        {busy ? 'Đang gửi…' : mode === 'scheduled' ? 'Lên lịch trên Page' : 'Đăng lên Page'}
      </button>, actionTarget)}
      {!isTauri() && <p className={ui.hint}>Đăng qua API yêu cầu ứng dụng desktop.</p>}
      <p className="m-0 min-h-[1em] text-[13px] text-(--muted)" role="status">{status}</p>
    </section>
  );
}
