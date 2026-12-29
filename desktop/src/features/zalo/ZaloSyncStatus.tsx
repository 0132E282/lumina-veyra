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
  phoneSync: SyncState | null;
  messageSync: SyncState | null;
  prefetch: { done: number; total: number } | null;
  cacheStatus: 'loading' | 'ready' | 'none' | 'error';
  sessionWarning: string | null;
  onSyncFromPhone: () => Promise<void>;
  onRefreshGroups: () => Promise<void>;
};

const groupMessages = {
  loading: 'Đang tải danh sách nhóm…',
  empty: 'Zalo chưa trả về nhóm nào. Dữ liệu đã lưu được giữ lại và có thể chưa cập nhật.',
  idle: 'Chưa nhận được trạng thái đồng bộ nhóm.',
  ready: 'Đã tải danh sách nhóm.',
  partial: 'Danh sách nhóm có thể chưa đầy đủ.',
} satisfies Record<Exclude<Props['groupSync'], 'error'>, string>;

const phoneProgress: Readonly<Record<string, string>> = {
  preparing: 'Đang chuẩn bị yêu cầu. Chưa xác nhận điện thoại đã nhận được yêu cầu.',
  waiting: 'Zalo báo yêu cầu đang chờ xác nhận; chưa xác minh được điện thoại đã nhận yêu cầu.',
  loading: 'Đang nhận tin nhắn từ điện thoại…',
};

const phoneErrors: Readonly<Record<string, string>> = {
  PHONE_REJECTED: 'Yêu cầu đồng bộ đã bị từ chối trên điện thoại.',
  PHONE_CANCELLED: 'Yêu cầu đồng bộ đã bị hủy trên điện thoại.',
  PHONE_BUSY: 'Điện thoại hoặc yêu cầu đồng bộ trước vẫn đang bận. Hãy thử lại sau hoặc kết nối lại Zalo.',
  PHONE_STORAGE: 'Điện thoại không đủ dung lượng để đồng bộ.',
  PHONE_LOGGED_OUT: 'Zalo trên điện thoại đã đăng xuất.',
  PHONE_TIMEOUT: 'Yêu cầu đồng bộ đã hết thời gian chờ. Kiểm tra Zalo trên điện thoại và kết nối rồi thử lại.',
  PHONE_RUNTIME: 'Node.js hiện tại không hỗ trợ giải nén dữ liệu đồng bộ.',
  PHONE_DATA: 'Dữ liệu đồng bộ nhận được không đầy đủ hoặc không đúng định dạng.',
  PHONE_DOWNLOAD: 'Không tải được dữ liệu đồng bộ từ Zalo. Kiểm tra kết nối rồi thử lại.',
  PHONE_PROVIDER: 'Zalo đã từ chối yêu cầu đồng bộ.',
};

function lookupMessage(messages: Readonly<Record<string, string>>, key: string, fallback: string): string {
  if (!Object.hasOwn(messages, key)) return fallback;
  return messages[key] ?? fallback;
}

function groupMessage({ connected, groupSync, groupSyncError }: Props) {
  if (groupSync === 'error') return groupSyncError || 'Không tải đầy đủ danh sách nhóm.';
  if (!connected) return 'Dữ liệu cục bộ có thể cũ và chưa đầy đủ.';
  return lookupMessage(groupMessages, groupSync, groupMessages.partial);
}

function RefreshGroups({ connected, groupSync, messageSync, onRefreshGroups }: Props) {
  if (!connected || groupSync === 'loading' || messageSync?.state === 'loading') return null;
  return (
    <button type="button" className={ui.btnSecondary} onClick={() => void onRefreshGroups()}>
      Đồng bộ lại
    </button>
  );
}

function GroupSyncStatus(props: Props) {
  const { selected = true, groupSyncNote, prefetch } = props;
  if (!selected) {
    return (
      <>
        <p>Chọn tài khoản này trong Hộp thư để quản lý đồng bộ.</p>
        <p />
      </>
    );
  }
  return (
    <>
      <RefreshGroups {...props} />
      <p>{groupMessage(props)}</p>
      {groupSyncNote && <p role="status">{groupSyncNote}</p>}
      {prefetch && (
        <p role="status">
          Đang tải tin nhóm {prefetch.done}/{prefetch.total}…
        </p>
      )}
    </>
  );
}

function messageStatus(sync: SyncState | null) {
  if (!sync) return 'Chỉ tải được lịch sử Zalo cung cấp cho phiên này.';
  if (sync.state === 'loading') return 'Đang tải tin nhắn cá nhân và nhóm…';
  const note =
    sync.state === 'partial'
      ? 'Chưa tải hết. Bạn có thể lấy thêm tin cá nhân từ điện thoại.'
      : 'Lịch sử có thể thiếu tin chỉ lưu trên thiết bị khác.';
  return `Zalo trả về ${sync.count} tin, gồm cả tin đã lưu. ${note}`;
}

function phoneStatus(sync: SyncState | null) {
  if (!sync) return 'Mở Zalo trên điện thoại để xác nhận. Tin đã lưu được giữ nguyên.';
  if (sync.state === 'error') {
    return lookupMessage(
      phoneErrors,
      sync.code ?? '',
      'Không nhận được lịch sử. Kiểm tra điện thoại và kết nối; nếu chờ quá lâu, kết nối lại Zalo trước khi thử lại.',
    );
  }
  const progress = lookupMessage(phoneProgress, sync.state, '');
  if (progress) return progress;
  const note = sync.state === 'partial' ? ' Một số tin chưa tải được.' : '';
  return `Đã bổ sung ${sync.count} tin vào Lumina.${note}`;
}

function MessageSyncStatus({ name, messageSync, phoneSync, onSyncFromPhone }: Props) {
  const phoneBusy = Object.hasOwn(phoneProgress, phoneSync?.state ?? '');
  return (
    <>
      <p role="status">{messageStatus(messageSync)}</p>
      <div className="mt-2 border-t border-(--line) pt-2">
        <p>Yêu cầu Zalo đồng bộ lịch sử cá nhân và nhóm còn trên điện thoại · {name}</p>
        <button
          type="button"
          disabled={phoneBusy}
          className={ui.btnSecondary + ' mt-2 mb-2 text-sm!'}
          onClick={() => void onSyncFromPhone()}
        >
          {phoneBusy ? 'Đang đồng bộ…' : 'Đồng bộ toàn bộ tin nhắn'}
        </button>
        <p role="status">{phoneStatus(phoneSync)}</p>
      </div>
    </>
  );
}

export function ZaloSyncStatus(props: Props) {
  const { name, selected = true, connected, groupSyncAt, cacheStatus, sessionWarning } = props;
  const [syncDetailsOpen, setSyncDetailsOpen] = useState(false);
  const syncDialog = useRef<HTMLDialogElement>(null);
  const dialogId = useId();
  const titleId = useId();
  useEffect(() => {
    const dialog = syncDialog.current;
    if (dialog && dialog.open !== syncDetailsOpen) {
      if (syncDetailsOpen) dialog.showModal();
      else dialog.close();
    }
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
          <GroupSyncStatus {...props} />
          {groupSyncAt ? (
            <p>
              Lần đồng bộ cuối:{' '}
              {new Date(groupSyncAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
            </p>
          ) : null}
          {connected && <MessageSyncStatus {...props} />}
          {cacheStatus === 'error' && (
            <p role="alert">Không đọc hoặc lưu được cache cục bộ; đồng bộ Zalo vẫn có thể tiếp tục.</p>
          )}
          {sessionWarning && <p role="alert">{sessionWarning}</p>}
        </div>
      </dialog>
    </>
  );
}
