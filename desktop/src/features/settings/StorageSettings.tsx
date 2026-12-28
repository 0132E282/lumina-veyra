import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/features/ai/luminaCli';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

interface Location {
  path: string;
  isDefault: boolean;
}
interface Suggestion {
  label: string;
  path: string;
}

/**
 * Nơi lưu project video và cuộc trò chuyện Agent. Nguồn: thư mục trên đĩa do project_store.rs quản lý.
 * Chọn Desktop, một thư mục bất kỳ hoặc thư mục Google Drive đã đồng bộ trên máy; dữ liệu hiện có được chép sang.
 */
export function StorageSettings() {
  const [location, setLocation] = useState<Location | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    void requestLuminaCli('storage_location_get', {}).then((value) => setLocation(value as Location), () => undefined);
    void requestLuminaCli('storage_location_suggestions', {}).then(
      (value) => setSuggestions(value as Suggestion[]),
      () => undefined,
    );
  }, []);
  if (!isTauri()) return null;

  async function apply(target: string | null) {
    setBusy(true);
    setNote(null);
    try {
      const next = (await requestLuminaCli('storage_location_set', { path: target })) as Location;
      setLocation(next);
      setNote('Đã đổi nơi lưu và chép dữ liệu sang. Đang tải lại…');
      window.setTimeout(() => window.location.reload(), 900);
    } catch (failure) {
      setNote(typeof failure === 'string' ? failure : 'Không đổi được nơi lưu.');
    } finally {
      setBusy(false);
    }
  }
  async function browse() {
    try {
      const chosen = await invoke<string | null>('storage_location_pick');
      if (chosen) setPath(chosen);
    } catch (failure) {
      setNote(typeof failure === 'string' ? failure : 'Không mở được hộp chọn thư mục.');
    }
  }

  return (
    <section className="mt-7" aria-label="Nơi lưu dữ liệu video">
      <h2 className="m-0 mb-1 text-[18px] text-[#35455e] dark:text-(--ink)">Nơi lưu dữ liệu video</h2>
      <p className="m-0 mb-3 text-[13px] text-[#4a5160] dark:text-(--muted)">
        Project video, ảnh, video đã tạo và cuộc trò chuyện Agent được lưu thành tệp. Chọn Desktop hoặc thư mục Google
        Drive đã đồng bộ để sao lưu tự động.
      </p>
      <p className="m-0 mb-3 break-all text-[13px] text-(--ink)" role="status">
        Đang lưu ở: <strong>{location?.path ?? '…'}</strong>
        {location?.isDefault ? ' (mặc định của app)' : ''}
      </p>
      {suggestions.length ? (
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Gợi ý nơi lưu">
          {suggestions.map((item) => (
            <button
              key={item.path}
              type="button"
              className={ui.btnSecondary}
              disabled={busy}
              onClick={() => {
                void apply(item.path);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#d0d5dd] bg-white px-3 text-[13px] text-(--ink) dark:bg-(--surface)"
          aria-label="Đường dẫn thư mục"
          placeholder="/Users/…/thư-mục"
          value={path}
          onChange={(event) => setPath(event.target.value)}
        />
        <button
          type="button"
          className={ui.btnSecondary}
          disabled={busy}
          onClick={() => {
            void browse();
          }}
        >
          Chọn thư mục…
        </button>
        <button
          type="button"
          className={ui.btnPrimary}
          disabled={busy || !path.trim()}
          onClick={() => {
            void apply(path.trim());
          }}
        >
          Lưu ở đây
        </button>
        {location && !location.isDefault ? (
          <button
            type="button"
            className={ui.btnSecondary}
            disabled={busy}
            onClick={() => {
              void apply(null);
            }}
          >
            Về mặc định
          </button>
        ) : null}
      </div>
      {note ? (
        <p className="mx-0 mt-2 mb-0 text-[12.5px] text-(--muted)" role="status">
          {note}
        </p>
      ) : null}
    </section>
  );
}
