import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useEffect, useId, useRef, useState } from 'react';

type SyncState = { state: string; count: number; code?: string };
type Props = {
  name: string;
  selected?: boolean;
  connected: boolean;
  groupSync: 'idle' | 'loading' | 'partial' | 'empty' | 'ready' | 'error';
  groupSyncError: string | null;
  groupSyncNote: string | null;
  groupSyncAt: number | null;
  phoneSync?: SyncState;
  messageSync?: SyncState;
  prefetch: { done: number; total: number } | null;
  cacheStatus: 'loading' | 'ready' | 'none' | 'error';
  sessionWarning: string | null;
  onSyncFromPhone: () => Promise<void>;
  onRefreshGroups: () => Promise<void>;
};

export function ZaloSyncStatus({
  name,
  selected = true,
  connected,
  groupSync,
  groupSyncError,
  groupSyncNote,
  groupSyncAt,
  phoneSync,
  messageSync,
  prefetch,
  cacheStatus,
  sessionWarning,
  onSyncFromPhone,
  onRefreshGroups,
}: Props) {
  const phoneBusy =
    phoneSync?.state === 'preparing' || phoneSync?.state === 'waiting' || phoneSync?.state === 'loading';
  const [syncDetailsOpen, setSyncDetailsOpen] = useState(false);
  const syncDialog = useRef<HTMLDialogElement>(null);
  const dialogId = useId();
  const titleId = useId();
  useEffect(() => {
    const dialog = syncDialog.current;
    if (!dialog) return;
    if (syncDetailsOpen && !dialog.open) dialog.showModal();
    else if (!syncDetailsOpen && dialog.open) dialog.close();
  }, [syncDetailsOpen]);
  useEffect(() => setSyncDetailsOpen(false), [connected, selected]);
  return (
    <>
      <button
        type="button"
        className={ui.btnSecondary}
        aria-haspopup="dialog"
        aria-expanded={syncDetailsOpen}
        aria-controls={dialogId}
        aria-label={`Đồng bộ ${name}`}
        onClick={() => setSyncDetailsOpen(true)}
      >
        Đồng bộ
      </button>
      <dialog
        id={dialogId}
        ref={syncDialog}
        className={ui.dialog + ' max-h-[min(90vh,720px)] overflow-y-auto text-sm leading-relaxed'}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          setSyncDetailsOpen(false);
        }}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={titleId} className="mb-0!">
            Trạng thái đồng bộ · {name}
          </h2>
          <button type="button" className={ui.closeX} aria-label="Đóng" onClick={() => setSyncDetailsOpen(false)}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="space-y-2 text-(--muted)">
          {!selected && <p>Chọn tài khoản này trong Hộp thư để quản lý đồng bộ.</p>}
          {selected && connected && groupSync !== 'loading' && messageSync?.state !== 'loading' && (
            <button type="button" className={ui.btnSecondary} onClick={() => void onRefreshGroups()}>
              Đồng bộ lại
            </button>
          )}
          <p>
            {!selected ? null : groupSync === 'error'
              ? groupSyncError || 'Không tải đầy đủ danh sách nhóm.'
              : !connected
                ? 'Dữ liệu cục bộ có thể cũ và chưa đầy đủ.'
                : groupSync === 'loading'
                  ? 'Đang tải danh sách nhóm…'
                  : groupSync === 'empty'
                    ? 'Zalo chưa trả về nhóm nào. Dữ liệu đã lưu được giữ lại và có thể chưa cập nhật.'
                    : groupSync === 'idle'
                      ? 'Chưa nhận được trạng thái đồng bộ nhóm.'
                      : groupSync === 'ready'
                        ? 'Đã tải danh sách nhóm.'
                        : 'Danh sách nhóm có thể chưa đầy đủ.'}
          </p>
          {selected && groupSyncNote && <p role="status">{groupSyncNote}</p>}
          {selected && prefetch && <p role="status">Đang tải tin nhóm {prefetch.done}/{prefetch.total}…</p>}
          {groupSyncAt ? (
            <p>
              Lần đồng bộ cuối:{' '}
              {new Date(groupSyncAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
            </p>
          ) : null}
          {connected && (
            <p role="status">
              {messageSync?.state === 'loading'
                ? 'Đang tải tin nhắn cá nhân và nhóm…'
                : messageSync
                  ? `Zalo trả về ${messageSync.count} tin, gồm cả tin đã lưu. ${messageSync.state === 'partial' ? 'Chưa tải hết. Bạn có thể lấy thêm tin cá nhân từ điện thoại.' : 'Lịch sử có thể thiếu tin chỉ lưu trên thiết bị khác.'}`
                  : 'Chỉ tải được lịch sử Zalo cung cấp cho phiên này.'}
            </p>
          )}
          {connected && (
            <div className="mt-2 border-t border-(--line) pt-2">
              <p>Tin nhắn cá nhân trong 14 ngày qua · {name}</p>
              <button
                type="button"
                disabled={phoneBusy}
                className={ui.btnSecondary + ' mt-2 mb-2 text-sm!'}
                onClick={() => void onSyncFromPhone()}
              >
                {phoneBusy ? 'Đang đồng bộ…' : 'Đồng bộ từ điện thoại'}
              </button>
              <p role="status">
                {phoneSync?.state === 'preparing'
                  ? 'Đang chuẩn bị yêu cầu. Chưa xác nhận điện thoại đã nhận được yêu cầu.'
                  : phoneSync?.state === 'waiting'
                    ? 'Zalo báo yêu cầu đang chờ xác nhận; chưa xác minh được điện thoại đã nhận yêu cầu.'
                    : phoneSync?.state === 'loading'
                      ? 'Đang nhận tin nhắn từ điện thoại…'
                      : phoneSync?.state === 'error'
                        ? phoneSync.code === 'PHONE_REJECTED'
                          ? 'Yêu cầu đồng bộ đã bị từ chối trên điện thoại.'
                          : phoneSync.code === 'PHONE_CANCELLED'
                            ? 'Yêu cầu đồng bộ đã bị hủy trên điện thoại.'
                            : phoneSync.code === 'PHONE_BUSY'
                              ? 'Điện thoại hoặc yêu cầu đồng bộ trước vẫn đang bận. Hãy thử lại sau hoặc kết nối lại Zalo.'
                              : phoneSync.code === 'PHONE_STORAGE'
                                ? 'Điện thoại không đủ dung lượng để đồng bộ.'
                                : phoneSync.code === 'PHONE_LOGGED_OUT'
                                  ? 'Zalo trên điện thoại đã đăng xuất.'
                                  : phoneSync.code === 'PHONE_TIMEOUT'
                                    ? 'Yêu cầu đồng bộ đã hết thời gian chờ. Kiểm tra Zalo trên điện thoại và kết nối rồi thử lại.'
                                    : phoneSync.code === 'PHONE_RUNTIME'
                                      ? 'Node.js hiện tại không hỗ trợ giải nén dữ liệu đồng bộ.'
                                      : phoneSync.code === 'PHONE_DATA'
                                        ? 'Dữ liệu đồng bộ nhận được không đầy đủ hoặc không đúng định dạng.'
                                        : phoneSync.code === 'PHONE_DOWNLOAD'
                                          ? 'Không tải được dữ liệu đồng bộ từ Zalo. Kiểm tra kết nối rồi thử lại.'
                                          : phoneSync.code === 'PHONE_PROVIDER'
                                            ? 'Zalo đã từ chối yêu cầu đồng bộ.'
                                            : 'Không nhận được lịch sử. Kiểm tra điện thoại và kết nối; nếu chờ quá lâu, kết nối lại Zalo trước khi thử lại.'
                        : phoneSync
                          ? `Đã bổ sung ${phoneSync.count} tin vào Lumina.${phoneSync.state === 'partial' ? ' Một số tin chưa tải được.' : ''}`
                          : 'Mở Zalo trên điện thoại để xác nhận. Tin đã lưu được giữ nguyên.'}
              </p>
            </div>
          )}
          {cacheStatus === 'error' && (
            <p role="alert">Không đọc hoặc lưu được cache cục bộ; đồng bộ Zalo vẫn có thể tiếp tục.</p>
          )}
          {sessionWarning && <p role="alert">{sessionWarning}</p>}
        </div>
      </dialog>
    </>
  );
}
