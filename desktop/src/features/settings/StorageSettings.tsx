import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/shared/luminaCli';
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
    void requestLuminaCli('storage_location_get', {}).then(
      (value) => setLocation(value as Location),
      () => {},
    );
    void requestLuminaCli('storage_location_suggestions', {}).then(
      (value) => setSuggestions(value as Suggestion[]),
      () => {},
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

  function renderMoveConfirmation() {
    return (
      path && (
        <div className="flex flex-wrap items-center gap-2 border-t border-(--line) pt-4">
          <span className="min-w-0 flex-1 text-sm break-all text-(--ink)">
            Chuyển sang <strong>{path}</strong>? Dữ liệu hiện có được chép theo.
          </span>
          <button type="button" className={ui.btnSecondary} disabled={busy} onClick={() => setPath('')}>
            Hủy
          </button>
          <button type="button" className={ui.btnPrimary} disabled={busy} onClick={() => void apply(path)}>
            {busy ? 'Đang chuyển…' : 'Chuyển dữ liệu'}
          </button>
        </div>
      )
    );
  }

  return (
    <section
      className="mt-6 flex w-full flex-col gap-4 rounded-2xl border border-(--line) p-5"
      aria-label="Nơi lưu dữ liệu video"
    >
      <div>
        <h2 className="m-0 text-[16px] font-semibold text-(--ink)">Nơi lưu dữ liệu video</h2>
        <p className="m-0 mt-1 text-[13px] text-(--muted)">
          Project, ảnh, video và trò chuyện Agent. Chọn thư mục Google Drive đã đồng bộ để tự sao lưu.
        </p>
      </div>
      <div className="rounded-xl bg-(--soft) px-4 py-3" role="status">
        <small className="block text-(--muted)">Đang lưu ở{location?.isDefault ? ' (mặc định của app)' : ''}</small>
        <span className="text-sm font-medium break-all text-(--ink)">{location?.path ?? '…'}</span>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Đổi nơi lưu">
        <button type="button" className={ui.btnPrimary} disabled={busy} onClick={() => void browse()}>
          Đổi thư mục…
        </button>
        {suggestions.map((item) => (
          <button
            key={item.path}
            type="button"
            className={ui.btnSecondary}
            disabled={busy}
            onClick={() => setPath(item.path)}
          >
            {item.label}
          </button>
        ))}
        {location && !location.isDefault && (
          <button type="button" className={ui.btnSecondary} disabled={busy} onClick={() => void apply(null)}>
            Về mặc định
          </button>
        )}
      </div>
      {renderMoveConfirmation()}
      {note && (
        <p className="m-0 text-[13px] text-(--muted)" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
