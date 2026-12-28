// Presentational media library view. Import must go through a native picker command (not yet
// available: no dialog plugin or media IPC command exists), so the import button stays disabled
// and no file path is ever typed by the user.

export interface MediaAssetView {
  id: string;
  name: string;
  mime: string;
  size: number | null;
  present: boolean;
  pinned: boolean;
}

export function MediaPage({ assets }: { assets: MediaAssetView[] }) {
  return (
    <section aria-label="Thư viện media">
      <button type="button" disabled title="Cần lệnh chọn tệp native (chưa có)">
        Nhập media
      </button>
      {assets.length === 0 ? (
        <p>Chưa có media. Tệp nhập vào được sao chép vào kho của ứng dụng; tệp gốc không bị xóa.</p>
      ) : (
        <ul>
          {assets.map((asset) => (
            <li key={asset.id}>
              {asset.name} · {asset.mime}
              {asset.present ? '' : ' · thiếu tệp, cần relink'}
              <button
                type="button"
                disabled={asset.pinned}
                title={asset.pinned ? 'Đang được project/job sử dụng' : undefined}
              >
                Xóa
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
