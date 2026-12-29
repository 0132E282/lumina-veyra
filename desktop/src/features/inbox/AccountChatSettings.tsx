import { Icon } from '@/components/Icon';
import { invoke } from '@/shared/cliBridge';
import { messagingEnabled, setMessagingEnabled, useMessagingChanges } from '@/features/messenger/messaging-setting';
import { personalSyncStatus, startPersonalSync, type PersonalSyncStatus } from '@/features/messenger/personalApi';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { clearNextWordData, setNextWordEnabled, useNextWordEnabled } from '@/features/inbox/next-word-store';
import { ConfirmAIWrite } from '@/features/inbox/ConfirmAIWrite';
import {
  AI_ACCOUNT_PERMISSION_EVENT,
  aiKey,
  consentAt,
  grantWrite,
  policy,
  saveReadOnly,
} from '@/features/inbox/ai-policy';
import {
  isAccountReadOnly,
  readOnlySupported,
  saveAccountReadOnly,
  useAccountReadOnly,
} from '@/features/inbox/read-only';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const row =
  'flex flex-wrap items-center justify-between gap-3 border-t border-(--line) px-0 py-3 text-[15px] focus-within:outline-none!';
const note = 'mx-0 mt-1.5 mb-2.5 text-[13px] leading-normal text-(--muted) [overflow-wrap:anywhere]';
const alert =
  'mx-0 mt-1.5 mb-2.5 text-[13px] leading-normal text-[#dc4949] [overflow-wrap:anywhere] dark:text-[#ff9595]';
export const toggle =
  "m-0 ml-auto h-6 w-[42px] cursor-pointer appearance-none rounded-[20px] bg-[#98a2b3] p-[3px] before:block before:size-[18px] before:rounded-full before:bg-white before:content-[''] checked:bg-[#155eef] checked:before:translate-x-[18px] disabled:cursor-not-allowed disabled:opacity-55 motion-safe:before:transition-[translate] motion-safe:before:duration-[180ms] motion-safe:before:ease-out";

// Local Lumina settings, scoped by channel and account.
const event = AI_ACCOUNT_PERMISSION_EVENT;
function snapshot(account: string) {
  try {
    return account ? localStorage.getItem(aiKey(account)) : 'manual-read';
  } catch {
    return 'manual-read';
  }
}
export function canWrite(account: string, inherited: boolean) {
  if (isAccountReadOnly(account)) return false;
  const { write, defaultOn } = policy(snapshot(account));
  return write && (!inherited || defaultOn);
}
function subscribe(update: () => void) {
  window.addEventListener(event, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(event, update);
    window.removeEventListener('storage', update);
  };
}
/**
 * Saves the Lumina-only AI permission of one account; throws when storage is unavailable.
 * Enabling writing must only be called after the user confirmed in ConfirmAIWrite.
 */
export function saveAccountAI(account: string, enabled: boolean, writable: boolean) {
  if (writable) grantWrite(localStorage, account, enabled);
  else saveReadOnly(localStorage, account, enabled);
  window.dispatchEvent(new Event(event));
}
export function useAccountAI(account: string) {
  return policy(useSyncExternalStore(subscribe, () => snapshot(account)));
}
function useConsent(account: string) {
  return useSyncExternalStore(subscribe, () => {
    try {
      return consentAt(localStorage, account);
    } catch {
      return null;
    }
  });
}

function AccountReadOnly({ account }: { account: string }) {
  const on = useAccountReadOnly(account);
  const [error, setError] = useState('');
  return (
    <>
      <label className={row}>
        Chế độ chỉ đọc cho AI
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(event) => {
            try {
              saveAccountReadOnly(account, event.target.checked);
              setError('');
            } catch {
              setError('Không lưu được chế độ chỉ đọc trên máy.');
            }
          }}
        />
      </label>
      <p className={note}>
        Mặc định AI chỉ đọc và không tự gửi từ tài khoản này. Hội thoại được bạn xác nhận và lưu quyền riêng vẫn có thể
        cho phép AI trả lời. Bạn vẫn có thể trực tiếp nhắn tin và thao tác trên Zalo qua Lumina.
      </p>
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function accountReplyHint(readOnly: boolean, write: boolean, defaultOn: boolean) {
  if (readOnly) return 'Mặc định tài khoản chỉ đọc; các hội thoại được xác nhận riêng vẫn có thể cho phép AI nhắn tin.';
  if (!write) return 'AI mặc định không tự gửi; quyền đã xác nhận riêng cho hội thoại được hỗ trợ vẫn có hiệu lực.';
  return defaultOn
    ? 'AI có thể tự trả lời tin mới trong hội thoại đang mở.'
    : 'AI chỉ được gửi tin trong hội thoại bạn đã bật trả lời tự động.';
}

function AccountAIRules({ account, name }: { account: string; name: string }) {
  const { write, defaultOn } = useAccountAI(account);
  const readOnly = useAccountReadOnly(account);
  const consent = useConsent(account);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  function update(enabled: boolean, writable: boolean) {
    if (writable && !write) {
      setAsking(true);
      return;
    }
    try {
      saveAccountAI(account, enabled, writable);
      setError('');
    } catch {
      setError('Không lưu được cài đặt AI trên máy.');
    }
  }
  return (
    <>
      <label className={row}>
        Bật AI mặc định
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={defaultOn}
          onChange={(event) => update(event.target.checked, write)}
        />
      </label>
      <label className={row}>
        Quyền chat của AI
        <Select
          value={write ? 'write' : 'read'}
          onChange={(event) => update(defaultOn, event.target.value === 'write')}
        >
          <option value="read">Chỉ đọc</option>
          <option value="write">Đọc và nhắn tin</option>
        </Select>
      </label>
      <ConfirmAIWrite
        name={name}
        open={asking}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          try {
            saveAccountAI(account, defaultOn, true);
            setError('');
          } catch {
            setError('Không lưu được cài đặt AI trên máy.');
          }
        }}
      />
      <p className={note}>
        Mặc định AI chỉ đọc. Bạn có thể cho phép AI nhắn tin theo tài khoản hoặc hội thoại được hỗ trợ.
      </p>
      {write && (
        <p className={note}>
          Đã cho phép đọc và nhắn tin{consent ? ' lúc ' + new Date(consent).toLocaleString('vi-VN') : ''}.
        </p>
      )}
      <p className={note}>{accountReplyHint(readOnly, write, defaultOn)}</p>
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function ComposerNextWord() {
  const on = useNextWordEnabled();
  const [cleared, setCleared] = useState(false);
  return (
    <>
      <label className={row}>
        Gợi ý từ tiếp theo
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(event) => setNextWordEnabled(event.target.checked)}
        />
      </label>
      <p className={note}>
        Chỉ học và lưu trên máy này; không lưu nguyên văn tin, không gửi đi. Nhấn Tab hoặc → để nhận gợi ý, Esc để bỏ.
      </p>
      <button
        type="button"
        className="mb-2 cursor-pointer rounded-lg border border-(--line) bg-transparent px-3 py-1.5 text-sm text-inherit"
        onClick={() => {
          clearNextWordData();
          setCleared(true);
        }}
      >
        {cleared ? 'Đã xóa dữ liệu gợi ý' : 'Xóa dữ liệu gợi ý đã học'}
      </button>
    </>
  );
}

function MessengerSync({ slot }: { slot: string }) {
  const [status, setStatus] = useState<PersonalSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useMessagingChanges();
  const enabled = messagingEnabled(slot);
  useEffect(() => {
    if (!status?.running) return;
    let active = true;
    const timer = window.setInterval(() => {
      void personalSyncStatus(slot)
        .then((next) => {
          if (active) setStatus(next);
        })
        .catch((failure) => {
          if (active) {
            setError(failure instanceof Error ? failure.message : 'Không đọc được trạng thái đồng bộ.');
            setStatus(null);
          }
        });
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [slot, status?.running]);
  async function start() {
    setBusy(true);
    setError('');
    try {
      const result = await startPersonalSync(slot);
      setStatus({ running: true, done: 0, total: result.total });
    } catch (failure) {
      if (failure instanceof Error && failure.message === 'Đang đồng bộ.') {
        try {
          setStatus(await personalSyncStatus(slot));
        } catch {
          setError('Không đọc được trạng thái đồng bộ.');
        }
      } else setError(failure instanceof Error ? failure.message : 'Không thể bắt đầu đồng bộ.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="border-t border-(--line) py-3">
      <label className="flex items-center gap-3 pb-3">
        Cho phép gửi tin trong Lumina
        <input
          type="checkbox"
          role="switch"
          className={toggle}
          checked={enabled}
          onChange={(event) => {
            try {
              setMessagingEnabled(slot, event.target.checked);
              setError('');
            } catch {
              setError('Không lưu được cài đặt nhắn tin trên máy.');
            }
          }}
        />
      </label>
      <p className={note}>
        Chỉ áp dụng cho việc gửi từ hộp thư Lumina của tài khoản này; không thay đổi Facebook hoặc API cục bộ.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>Đồng bộ tin nhắn</span>
        <button
          type="button"
          className={ui.btnSecondary}
          disabled={busy || !!status?.running}
          onClick={() => void start()}
        >
          {busy || status?.running ? 'Đang đồng bộ…' : 'Đồng bộ ngay'}
        </button>
      </div>
      <p className={note}>
        Mở lần lượt các hội thoại đang có trong danh sách và lưu tin được trang tải. Việc mở có thể đánh dấu tin đã đọc
        trên Facebook; không bao gồm toàn bộ lịch sử.
      </p>
      {status && (
        <p role="status" className={note}>
          Đã thử mở {status.done}/{status.total} hội thoại. Một số hội thoại có thể không tải được.
        </p>
      )}
      {error && (
        <p role="alert" className={alert}>
          {error}
        </p>
      )}
    </div>
  );
}

type GroupDiagnostics = {
  navRegions: number;
  labelledRegions: number;
  sidebarLinks: number;
  sidebarScrollables: number;
  scrollCandidates: number;
  scrollTargets: number;
  scrollMoves: number;
  maxScroll: number;
  maxOffset: number;
  outsideSection: number;
  missingActivity: number;
  duplicateGroups: number;
  matchedLinks: number;
  network?: {
    operation: string;
    responses: number;
    groups: number;
    edges: number;
    pageInfo: number;
    hasNext: number;
  }[];
};
type FacebookGroupSync = {
  api_version: number;
  running: boolean;
  seen: number;
  steps: number;
  scan_limit: number;
  error: string | null;
  groups: { id: string; name: string }[];
  diagnostics?: GroupDiagnostics | null;
};
const GROUP_TIMEOUT_MS = 8000;
function groupInvoke<T>(command: string, slot: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () =>
        reject(
          new Error(
            'Không nhận được phản hồi từ trình duyệt. Tác vụ có thể vẫn đang chạy; hãy kiểm tra lại trước khi thử.',
          ),
        ),
      GROUP_TIMEOUT_MS,
    );
    void invoke<T>(command, { slot }).then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}
function checkedGroupStatus(status: FacebookGroupSync): FacebookGroupSync {
  if (status?.api_version !== 9)
    throw new Error('Ứng dụng chưa cập nhật phần đồng bộ nhóm. Hãy build và khởi động lại ứng dụng.');
  return status;
}
function groupError(failure: unknown) {
  const message = typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : '';
  if (/not allowed|command not found/i.test(message))
    return 'Ứng dụng đang chạy chưa có lệnh đồng bộ nhóm. Hãy build và khởi động lại ứng dụng.';
  return message || 'Không đọc được trạng thái nhóm.';
}
function FacebookGroupsSync({ slot }: { slot: string }) {
  const [status, setStatus] = useState<FacebookGroupSync | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const needsRestart = /trình duyệt đọc nhóm chưa được cập nhật/i.test(status?.error || '');
  useEffect(() => {
    const version = ++revision.current;
    void groupInvoke<FacebookGroupSync>('messenger_facebook_groups_status', slot)
      .then(checkedGroupStatus)
      .then((value) => {
        if (revision.current === version) {
          setStatus(value);
          setError('');
        }
      })
      .catch((failure) => {
        if (revision.current === version) setError(groupError(failure));
      });
    return () => {
      revision.current++;
    };
  }, [slot]);
  useEffect(() => {
    if (!status?.running) return;
    let active = true;
    let timer: number;
    const version = revision.current;
    const refresh = async () => {
      try {
        const value = checkedGroupStatus(
          await groupInvoke<FacebookGroupSync>('messenger_facebook_groups_status', slot),
        );
        if (!active || revision.current !== version) return;
        setStatus(value);
        setError('');
        if (value.running) timer = window.setTimeout(() => void refresh(), 2000);
      } catch (failure) {
        if (!active || revision.current !== version) return;
        setStatus((previous) => (previous ? { ...previous, running: false } : previous));
        setError(groupError(failure));
      }
    };
    timer = window.setTimeout(() => void refresh(), 2000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [slot, status?.running]);
  async function start() {
    const version = ++revision.current;
    setBusy(true);
    setError('');
    try {
      await groupInvoke<void>('messenger_sync_facebook_groups', slot);
      const next = checkedGroupStatus(await groupInvoke<FacebookGroupSync>('messenger_facebook_groups_status', slot));
      if (revision.current === version) setStatus(next);
    } catch (failure) {
      if (revision.current === version) {
        setStatus((previous) => (previous ? { ...previous, running: false } : previous));
        setError(groupError(failure));
      }
    } finally {
      if (revision.current === version) setBusy(false);
    }
  }
  return (
    <div className="border-t border-(--line) py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>Đồng bộ nhóm Facebook</span>
        <button
          type="button"
          className={ui.btnSecondary}
          disabled={busy || !status || !!status.running || needsRestart}
          onClick={() => void start()}
        >
          {busy || status?.running ? 'Đang đồng bộ…' : 'Đồng bộ nhóm'}
        </button>
      </div>
      <p className={note}>
        Chỉ ghi nhận nhóm xuất hiện trong mục nhóm của bạn hoặc nhóm đã tham gia. Danh sách có thể chưa đầy đủ và được
        lưu trên máy theo tài khoản; không thay đổi nhóm.
      </p>
      {status?.running && (
        <div role="status" className={note}>
          <label htmlFor={`group-sync-${slot}`}>
            Lượt quét {status.steps}/{status.scan_limit} · đã thấy {status.seen} nhóm; chưa biết tổng số nhóm.
          </label>
          <progress
            id={`group-sync-${slot}`}
            className="mt-1 block h-2 w-full accent-(--blue)"
            max={status.scan_limit}
            value={Math.min(status.steps, status.scan_limit)}
          />
          <p>Giữ cửa sổ Facebook đang đồng bộ ở phía trước cho đến khi hoàn tất.</p>
        </div>
      )}
      {!status?.running && !!status?.groups.length && (
        <details className="text-sm">
          <summary>Lần trước ghi nhận {status.groups.length} nhóm · có thể thiếu</summary>
          <ul className="mt-2 max-h-40 overflow-y-auto pl-5">
            {status.groups.map((group) => (
              <li key={group.id}>{group.name}</li>
            ))}
          </ul>
        </details>
      )}
      {!status?.running &&
        status?.diagnostics?.scrollTargets === 1 &&
        status.diagnostics.maxScroll > 0 &&
        status.diagnostics.maxOffset >= status.diagnostics.maxScroll && (
          <p className={note}>
            Đã tới cuối vùng cuộn được chọn; chưa xác định được Facebook còn nhóm chưa tải hay không.
          </p>
        )}
      {(error || status?.error) && (
        <p role="alert" className={alert}>
          {error || status?.error}
        </p>
      )}
    </div>
  );
}

export function AccountChatSettings({
  account,
  name,
  messengerSlot,
  children,
}: {
  account: string;
  name: string;
  messengerSlot?: string;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [showGroups, setShowGroups] = useState(false);
  return (
    <>
      <button
        type="button"
        className={ui.btnSecondary + ' inline-flex items-center justify-center gap-1.5 whitespace-nowrap'}
        aria-haspopup="dialog"
        aria-label={'Cài đặt cho ' + name}
        onClick={() => {
          dialog.current?.showModal();
          setShowGroups(true);
          if (body.current) body.current.scrollTop = 0;
        }}
      >
        <Icon name="settings" size={17} />
        Cài đặt
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={
            ui.dialog +
            ' h-[min(740px,calc(100dvh-32px))] max-h-[calc(100dvh-32px)] w-[min(760px,calc(100vw-32px))]! max-w-[calc(100vw-32px)] overflow-hidden bg-(--surface)! p-0! text-base open:flex open:flex-col text-(--ink) motion-safe:open:animate-[reply-open_180ms_ease-out]'
          }
          aria-label="Cài đặt tài khoản"
          onClose={() => setShowGroups(false)}
        >
          <header className="flex shrink-0 items-start justify-between gap-3 bg-(--surface) px-[22px] pt-[22px] pb-3">
            <div className="min-w-0">
              <h2 className="m-0! text-[19px]!">Cài đặt tài khoản</h2>
              <span className="mt-1 block text-sm text-(--muted) [overflow-wrap:anywhere]">{name}</span>
            </div>
            <button
              className="grid min-h-10 w-[34px] shrink-0 cursor-pointer place-items-center border-0 bg-transparent text-[15px]! text-(--muted)!"
              type="button"
              aria-label="Đóng"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-[22px] pb-[22px]" data-account-settings-body>
            {messengerSlot && (
              <>
                <MessengerSync slot={messengerSlot} />
                {showGroups && <FacebookGroupsSync slot={messengerSlot} />}
              </>
            )}
            {readOnlySupported(account) && <AccountReadOnly account={account} />}
            <AccountAIRules account={account} name={name} />
            <ComposerNextWord />
            {children}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
