import { ui } from '@/components/ui';
import { sys } from '@/features/system/SystemInsights';
import { appStorage, errorText, formatBytes, type AppStorage } from '@/features/system/system-api';
import { useCallback, useEffect, useState } from 'react';

/** Tên dễ hiểu của các thư mục app tạo; thư mục lạ hiện đúng tên gốc. */
const FOLDERS: Record<string, [label: string, note: string]> = {
  'remotion-studio': ['Video dựng bằng Remotion', 'Media'],
  projects: ['Dự án và tệp media của dự án', 'Media'],
  publishing: ['Ảnh, video chờ đăng', 'Media'],
  'zalo-private': ['Zalo: tin nhắn, ảnh đã lưu và sao lưu', 'Tin nhắn'],
  'messenger-personal-history': ['Lịch sử Messenger', 'Tin nhắn'],
  'personal-post-playwright': ['Trình duyệt đăng bài tự động', 'Trình duyệt'],
  'personal-browser': ['Hồ sơ trình duyệt tài khoản', 'Trình duyệt'],
  '': ['Tệp cài đặt lẻ', 'Cài đặt'],
};

export function StoragePanel({ active }: { active: boolean }) {
  const [storage, setStorage] = useState<AppStorage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    setError('');
    appStorage()
      .then(setStorage)
      .catch((failure) => setError(errorText(failure)))
      .finally(() => setLoading(false));
  }, []);
  // Đếm cả thư mục tốn thời gian: chỉ đọc khi mở tab, không lặp theo chu kỳ.
  useEffect(() => {
    if (active) load();
  }, [active, load]);
  const total = storage?.entries.reduce((sum, entry) => sum + entry.bytes, 0) ?? 0;
  function renderFolderUsage() {
    return (
      <>
        {storage && (
          <ul className="m-0 grid list-none gap-2.5 p-0 text-[14px]">
            {storage.entries.map((entry) => {
              const [label, kind] = Object.hasOwn(FOLDERS, entry.name) ? FOLDERS[entry.name]! : [entry.name, 'Khác'];
              const share = total ? Math.round((entry.bytes / total) * 100) : 0;
              return (
                <li key={entry.name} className="grid gap-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong>{label}</strong>{' '}
                      <small className="text-(--muted)">
                        {kind}
                        {entry.name && ` · ${entry.name}/`} · {entry.files.toLocaleString('vi-VN')} tệp
                      </small>
                    </span>
                    <span className="tabular-nums">{formatBytes(entry.bytes)}</span>
                  </span>
                  <span className="block h-1.5 overflow-hidden rounded-full bg-(--blue-soft)">
                    <span className="block h-full rounded-full bg-(--blue)" style={{ width: share + '%' }} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {storage?.partial && <p className={sys.muted}>Quá nhiều tệp nên mới đếm một phần.</p>}
      </>
    );
  }

  return (
    <section className={sys.card} aria-labelledby="sys-veyra">
      <h2 className={sys.cardH2} id="sys-veyra">
        Dữ liệu Veyra AI đang lưu{storage ? ` · ${formatBytes(total)}` : ''}
      </h2>
      <p className={sys.muted}>Chỉ xem, không xóa gì. {storage?.path}</p>
      {error && (
        <p className={sys.warn} role="alert">
          {error}
        </p>
      )}
      {!storage && loading && <p className={sys.muted}>Đang đếm…</p>}
      {renderFolderUsage()}
      <button type="button" className={ui.btnSecondary + ' mt-3 self-start'} disabled={loading} onClick={load}>
        {loading ? 'Đang đếm…' : 'Đếm lại'}
      </button>
    </section>
  );
}
