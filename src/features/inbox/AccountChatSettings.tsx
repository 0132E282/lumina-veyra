import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { setEmoticonsEnabled, useEmoticonsEnabled } from '@/features/inbox/emoticon-setting';
import { clearNextWordData, setNextWordEnabled, useNextWordEnabled } from '@/features/inbox/next-word-store';
import {
  accountNotice,
  loadNotificationSettings,
  muteUntil,
  saveAccountNotice,
  setMute,
  type AccountNotice,
} from '@/features/inbox/notification-settings';
import { ConfirmAIWrite } from '@/features/inbox/ConfirmAIWrite';
import { AI_ACCOUNT_PERMISSION_EVENT, aiKey, consentAt, grantWrite, policy, saveReadOnly } from '@/features/inbox/ai-policy';
import {
  isAccountReadOnly,
  readOnlySupported,
  saveAccountReadOnly,
  useAccountReadOnly,
} from '@/features/inbox/read-only';
import { useRef, useState, useSyncExternalStore } from 'react';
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
        Mặc định AI chỉ đọc và không tự gửi từ tài khoản này. Hội thoại được bạn xác nhận và lưu quyền riêng vẫn có thể cho phép AI trả lời. Bạn vẫn có thể trực tiếp nhắn tin và thao tác trên Zalo qua Lumina.
      </p>
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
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
          <option value="write">Đọc và trả lời</option>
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
      <p className={note}>Mặc định AI chỉ đọc. Bạn có thể cho phép AI trả lời theo tài khoản hoặc hội thoại được hỗ trợ.</p>
      {write && (
        <p className={note}>
          Đã cho phép đọc và trả lời{consent ? ' lúc ' + new Date(consent).toLocaleString('vi-VN') : ''}.
        </p>
      )}
      <p className={note}>
        {readOnly
          ? 'Mặc định tài khoản chỉ đọc; các hội thoại được xác nhận riêng vẫn có thể cho phép AI trả lời.'
          : !write
            ? 'AI mặc định không tự gửi; quyền đã xác nhận riêng cho hội thoại được hỗ trợ vẫn có hiệu lực.'
            : defaultOn
              ? 'AI có thể tự trả lời tin mới trong hội thoại đang mở.'
              : 'AI chỉ được gửi tin trong hội thoại bạn đã bật trả lời tự động.'}
      </p>
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function ComposerEmoticons() {
  const on = useEmoticonsEnabled();
  return (
    <>
      <label className={row}>
        Tự đổi ký tự biểu cảm thành emoji
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(event) => setEmoticonsEnabled(event.target.checked)}
        />
      </label>
      <p className={note}>Ví dụ gõ :&gt; rồi nhấn cách. Áp dụng cho mọi hội thoại, chỉ lưu trên máy này.</p>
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

function AccountNotifications({ account }: { account: string }) {
  const [notice, setNotice] = useState(() => accountNotice(account));
  const scope = JSON.stringify([account]);
  const [muted, setMuted] = useState(() => muteUntil(scope) !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeNotifications(on: boolean) {
    setBusy(true);
    setError('');
    try {
      await setMute(scope, on ? undefined : 0);
      setMuted(!on);
    } catch {
      setError('Không lưu được tùy chọn thông báo.');
    } finally {
      setBusy(false);
    }
  }
  async function update(patch: AccountNotice) {
    const next = { ...notice, ...patch };
    setBusy(true);
    setError('');
    try {
      await saveAccountNotice(account, next);
      setNotice(next);
    } catch {
      setError('Không lưu được tùy chọn thông báo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label className={row}>
        Thông báo tin nhắn
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={!muted}
          disabled={busy}
          onChange={(event) => void changeNotifications(event.target.checked)}
        />
      </label>
      {!muted && (
        <>
          {loadNotificationSettings().doNotDisturb && (
            <p className={note}>Thông báo tin nhắn đang tắt (không làm phiền) trên toàn ứng dụng.</p>
          )}
          <label className={row}>
            Chuông thông báo
            <Select
              disabled={busy}
              value={notice.sound === undefined ? '' : String(notice.sound)}
              onChange={(event) =>
                void update({ sound: event.target.value ? event.target.value === 'true' : undefined })
              }
            >
              <option value="">Theo mặc định</option>
              <option value="true">Bật</option>
              <option value="false">Tắt</option>
            </Select>
          </label>
          <label className={row}>
            Nội dung hiển thị
            <Select
              disabled={busy}
              value={notice.preview ?? ''}
              onChange={(event) =>
                void update({ preview: (event.target.value || undefined) as AccountNotice['preview'] })
              }
            >
              <option value="">Theo mặc định</option>
              <option value="sender">Tên người gửi</option>
              <option value="full">Tên và nội dung</option>
              <option value="hidden">Ẩn tất cả</option>
            </Select>
          </label>
          {['discord:personal:', 'zalo:', 'messenger:personal:'].some((prefix) => account.startsWith(prefix)) && (
            <>
              <label className={row}>
                Thông báo trong nhóm / máy chủ
                <Select
                  disabled={busy}
                  value={notice.notifyScope ?? ''}
                  onChange={(event) =>
                    void update({ notifyScope: (event.target.value || undefined) as AccountNotice['notifyScope'] })
                  }
                >
                  <option value="">Theo mặc định (chỉ khi được tag)</option>
                  <option value="all">Mọi tin nhắn</option>
                  <option value="mentions">Chỉ khi được tag (@)</option>
                </Select>
              </label>
              <p className={note}>
                Chỉ áp dụng trong Lumina. Tin nhắn riêng luôn được báo. Mặc định hiện là "Chỉ khi được tag (@)": tin
                nhóm không tag không báo và không tính vào số chưa đọc.
                {account.startsWith('discord:personal:') &&
                  ' Với máy chủ Discord, chọn "Mọi tin nhắn" thì thêm tin mới ở kênh đang mở.'}
              </p>
            </>
          )}
        </>
      )}
      {error && (
        <p className={alert} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function AccountChatSettings({ account, name }: { account: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className={ui.btnSecondary + ' inline-flex items-center justify-center gap-1.5 whitespace-nowrap'}
        aria-haspopup="dialog"
        aria-label={'Cài đặt cho ' + name}
        onClick={() => dialog.current?.showModal()}
      >
        <Icon name="settings" size={17} />
        Cài đặt
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={
            ui.dialog +
            ' max-h-[90dvh] w-[min(460px,calc(100vw-32px))]! overflow-auto bg-(--surface)! p-[22px]! text-base text-(--ink) motion-safe:open:animate-[reply-open_180ms_ease-out]'
          }
          aria-label="Cài đặt tài khoản"
        >
          <header className="mb-3 flex items-center justify-between">
            <div className="min-w-0">
              <h2 className="m-0! text-[19px]!">Cài đặt tài khoản</h2>
              <span className="mt-1 block text-sm text-(--muted) [overflow-wrap:anywhere]">{name}</span>
            </div>
            <button
              className="grid min-h-10 w-[34px] cursor-pointer place-items-center border-0 bg-transparent text-[15px]! text-(--muted)!"
              type="button"
              aria-label="Đóng"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          {readOnlySupported(account) && <AccountReadOnly account={account} />}
          <AccountAIRules account={account} name={name} />
          <ComposerEmoticons />
          <ComposerNextWord />
          <AccountNotifications key={account} account={account} />
        </dialog>,
        document.body,
      )}
    </>
  );
}
