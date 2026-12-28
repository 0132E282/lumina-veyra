import { Select } from '@/components/Select';
import {
  accountNotice,
  applyNotificationSettings,
  loadNotificationSettings,
  mutedScopes,
  saveAccountNotice,
  setScopeNotifications,
  type NotificationSettings as Settings,
} from '@/features/inbox/notification-settings';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';

const option =
  'flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-[14px] not-first:border-t not-first:border-[#e9edf3] dark:not-first:border-(--line) [&_small]:mt-[5px] [&_small]:block [&_small]:text-[13px] [&_small]:text-[#64748b] dark:[&_small]:text-(--ink)';
const toggle =
  "m-0 h-6 w-10 cursor-pointer appearance-none rounded-[20px] bg-[#a3afc2] p-[3px] after:block after:size-[18px] after:rounded-full after:bg-white after:content-[''] checked:bg-[#2463eb] checked:after:translate-x-4";

// One row per platform; the personal accounts of a platform can be switched separately (they follow the platform when it is off).
const PLATFORMS: {
  scope: string;
  name: string;
  logo: string;
  note: string;
  personal?: { scope: string; name: string; note: string };
}[] = [
  {
    scope: 'discord',
    name: 'Discord',
    logo: '/brand-icons/discord.svg',
    note: 'Tin nhắn trực tiếp, nhóm và các kênh có người tag bạn.',
    personal: {
      scope: 'discord:personal',
      name: 'Tài khoản Discord cá nhân',
      note: 'Các tài khoản đăng nhập bằng Trình duyệt Lumina.',
    },
  },
  {
    scope: 'messenger',
    name: 'Messenger',
    logo: '/brand-icons/messenger.svg',
    note: 'Messenger cá nhân và Facebook Page.',
    personal: {
      scope: 'messenger:personal',
      name: 'Messenger cá nhân',
      note: 'Các tài khoản đăng nhập bằng Trình duyệt Lumina.',
    },
  },
  { scope: 'zalo', name: 'Zalo', logo: '/brand-icons/zalo.png', note: 'Tin nhắn Zalo cá nhân.' },
  { scope: 'mail', name: 'Mail', logo: '/brand-icons/gmail.png', note: 'Thư mới trong hộp thư đến.' },
  { scope: 'linkedin', name: 'LinkedIn', logo: '/brand-icons/linkedin.png', note: 'Tin nhắn LinkedIn.' },
];

// Shared policy for notifications inside the app and on the desktop.
export function NotificationSettings() {
  const [settings, setSettings] = useState<Settings>(loadNotificationSettings);
  const [tab, setTab] = useState('general');
  const [muted, setMuted] = useState<string[]>(mutedScopes);
  const [failure, setFailure] = useState('');
  const [testFeedback, setTestFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  // Sound per platform: follow the general setting, or force it on or off for that platform.
  const [sounds, setSounds] = useState<Record<string, boolean | undefined>>(() =>
    Object.fromEntries(PLATFORMS.map((platform) => [platform.scope, accountNotice(platform.scope).sound])),
  );
  const pickSound = (scope: string, value: string) => {
    const sound = value === 'on' ? true : value === 'off' ? false : undefined;
    setFailure('');
    void saveAccountNotice(scope, { ...accountNotice(scope), sound }).then(
      () => setSounds((previous) => ({ ...previous, [scope]: sound })),
      () => setFailure('Không lưu được cài đặt âm thanh.'),
    );
  };
  const flip = (scope: string, on: boolean) => {
    setFailure('');
    void setScopeNotifications(scope, on).then(
      () => setMuted(mutedScopes()),
      () => setFailure('Không lưu được cài đặt thông báo.'),
    );
  };
  const change = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    applyNotificationSettings(next);
  };
  const sendTestNotification = async () => {
    if (!isTauri() || sendingTest) return;
    setSendingTest(true);
    setTestFeedback(null);
    try {
      await invoke('notifications_test');
      setTestFeedback({ kind: 'success', message: 'Đã gửi yêu cầu thông báo thử.' });
    } catch {
      setTestFeedback({
        kind: 'error',
        message: 'Không gửi được thông báo thử. Hãy kiểm tra quyền thông báo của Lumina trong cài đặt hệ thống.',
      });
    } finally {
      setSendingTest(false);
    }
  };
  return (
    <section className="mx-auto max-w-[780px]" aria-labelledby="notifications-title">
      <h1 className="mx-0 mt-0 mb-1 text-xl text-(--ink)" id="notifications-title">
        Thông báo
      </h1>
      <p className="m-0 text-sm text-[#687386] dark:text-(--ink)">
        Tin mới hiện trong ứng dụng hoặc trên màn hình máy tính khi ứng dụng chạy nền.
      </p>
      <div
        role="tablist"
        aria-label="Phần cài đặt thông báo"
        className="mt-4 -mb-px grid auto-cols-fr grid-flow-col overflow-x-auto border-b border-[#dfe5ee] dark:border-(--line)"
      >
        {[
          { id: 'general', name: 'Chung', logo: '' },
          ...PLATFORMS.map((platform) => ({ id: platform.scope, name: platform.name, logo: platform.logo })),
        ].map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`notify-tab-${entry.id}`}
            aria-selected={tab === entry.id}
            aria-controls="notify-panel"
            onClick={() => setTab(entry.id)}
            className={
              '-mb-px inline-flex min-w-[104px] cursor-pointer items-center justify-center gap-2.5 border-0 border-b-2 bg-transparent px-4 py-3 text-[15px] whitespace-nowrap ' +
              (tab === entry.id
                ? 'border-b-(--blue) font-semibold text-(--blue)'
                : 'border-b-transparent text-[#475467] hover:text-(--ink) dark:text-(--muted)')
            }
          >
            {entry.logo && <img className="size-5 object-contain" src={entry.logo} alt="" />}
            {entry.name}
            {entry.logo && muted.includes(entry.id) && (
              <i className="size-2 rounded-full bg-[#98a2b3]" role="img" aria-label="Đã tắt" />
            )}
          </button>
        ))}
      </div>
      <div id="notify-panel" role="tabpanel" aria-labelledby={`notify-tab-${tab}`}>
        {tab === 'general' && (
          <>
            <h2 className="mx-0 mt-5 mb-2.5 text-base">Mặc định cho tin nhắn</h2>
            <div className="rounded-[14px] border border-[#dfe5ee] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:[&_select]:bg-black! dark:[&_select]:text-white! [&_select]:max-w-full">
              <label className={option}>
                <span>
                  <strong>Thông báo tin nhắn</strong>
                  <small>
                    {settings.doNotDisturb
                      ? 'Đang tắt (không làm phiền): không có thông báo nào cho tin nhắn mới trên mọi kênh.'
                      : 'Đang bật: tin mới hiện thông báo. Tắt để không làm phiền trên tất cả các kênh.'}
                  </small>
                </span>
                <input
                  className={toggle}
                  type="checkbox"
                  role="switch"
                  aria-label="Thông báo tin nhắn"
                  checked={!settings.doNotDisturb}
                  onChange={(event) => change({ doNotDisturb: !event.target.checked })}
                />
              </label>
              <label className={option}>
                <span>
                  <strong>Chuông thông báo</strong>
                  <small>Phát âm báo khi có thông báo mới.</small>
                </span>
                <input
                  className={toggle}
                  type="checkbox"
                  role="switch"
                  checked={settings.sound}
                  disabled={settings.doNotDisturb}
                  onChange={(event) => change({ sound: event.target.checked })}
                />
              </label>
              <label className={option}>
                <span>
                  <strong>Bong bóng chat nhỏ</strong>
                  <small>Hiện bong bóng ở góc màn hình khi có tin mới ở hội thoại bạn không đang xem.</small>
                </span>
                <input
                  className={toggle}
                  type="checkbox"
                  role="switch"
                  checked={settings.bubbles}
                  onChange={(event) => change({ bubbles: event.target.checked })}
                />
              </label>
              <label className={option} htmlFor="notification-preview">
                <span>
                  <strong>Nội dung hiển thị</strong>
                  <small>Chọn thông tin được phép hiện trên thông báo.</small>
                </span>
                <Select
                  id="notification-preview"
                  value={settings.preview}
                  disabled={settings.doNotDisturb}
                  onChange={(event) => change({ preview: event.target.value as Settings['preview'] })}
                >
                  <option value="sender">Chỉ tên người gửi (mặc định)</option>
                  <option value="full">Tên người gửi và nội dung</option>
                  <option value="hidden">Ẩn tất cả</option>
                </Select>
              </label>
            </div>
            <div className="mt-4 rounded-[14px] border border-[#dfe5ee] px-4 py-3 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <span>
                  <strong>Kiểm tra thông báo desktop</strong>
                  <small className="mt-[5px] block text-[13px] text-[#64748b] dark:text-(--muted)">
                    Gửi một thông báo mẫu để kiểm tra quyền thông báo của ứng dụng.
                  </small>
                </span>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center rounded-lg border border-[#d0d5dd] bg-transparent px-3 py-2 text-sm font-medium text-(--ink) hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/5"
                  disabled={!isTauri() || sendingTest}
                  aria-busy={sendingTest}
                  onClick={() => void sendTestNotification()}
                >
                  {sendingTest ? 'Đang gửi…' : 'Gửi thông báo thử'}
                </button>
              </div>
              {!isTauri() ? (
                <p className="mt-2 mb-0 text-sm text-[#687386] dark:text-(--muted)" role="status">
                  Thông báo thử chỉ dùng được trong ứng dụng desktop Lumina Veyra.
                </p>
              ) : testFeedback ? (
                <p
                  className={`mt-2 mb-0 text-sm ${testFeedback.kind === 'error' ? 'text-(--danger)' : 'text-(--muted)'}`}
                  role={testFeedback.kind === 'error' ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  {testFeedback.message}
                </p>
              ) : null}
            </div>
          </>
        )}
        {tab !== 'general' && (
          <>
            <p className="mt-6 mb-3.5 text-sm text-[#687386] dark:text-(--muted)">
              Tắt hẳn thông báo của một nền tảng; công tắc "Thông báo tin nhắn" ở trên mà tắt thì tắt tất cả. Chỉ áp
              dụng trong Lumina, không đổi gì trên nền tảng.
            </p>
            <div className="rounded-[14px] border border-[#dfe5ee] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)">
              {PLATFORMS.filter((platform) => platform.scope === tab).map((platform) => {
                const platformOn = !muted.includes(platform.scope);
                return (
                  <div key={platform.scope}>
                    <label className={option}>
                      <span className="flex items-center gap-3">
                        <img className="size-7 flex-none object-contain" src={platform.logo} alt="" />
                        <span>
                          <strong>{platform.name}</strong>
                          <small>{platform.note}</small>
                        </span>
                      </span>
                      <input
                        className={toggle}
                        type="checkbox"
                        role="switch"
                        aria-label={`Thông báo ${platform.name}`}
                        checked={platformOn}
                        disabled={settings.doNotDisturb}
                        onChange={(event) => flip(platform.scope, event.target.checked)}
                      />
                    </label>
                    <label className={option + ' pl-16!'} htmlFor={`sound-${platform.scope}`}>
                      <span>
                        <strong>Âm thanh báo</strong>
                        <small>Chuông khi có tin mới từ {platform.name}.</small>
                      </span>
                      <Select
                        id={`sound-${platform.scope}`}
                        value={sounds[platform.scope] === undefined ? 'default' : sounds[platform.scope] ? 'on' : 'off'}
                        disabled={
                          settings.doNotDisturb ||
                          !platformOn ||
                          (!settings.sound && sounds[platform.scope] === undefined)
                        }
                        onChange={(event) => pickSound(platform.scope, event.target.value)}
                      >
                        <option value="default">Theo cài đặt chung ({settings.sound ? 'bật' : 'tắt'})</option>
                        <option value="on">Luôn bật</option>
                        <option value="off">Luôn tắt</option>
                      </Select>
                    </label>
                    {platform.personal && (
                      <label className={option + ' pl-16!'}>
                        <span>
                          <strong>{platform.personal.name}</strong>
                          <small>{platform.personal.note}</small>
                        </span>
                        <input
                          className={toggle}
                          type="checkbox"
                          role="switch"
                          aria-label={`Thông báo ${platform.personal.name}`}
                          checked={platformOn && !muted.includes(platform.personal.scope)}
                          disabled={settings.doNotDisturb || !platformOn}
                          onChange={(event) => flip(platform.personal!.scope, event.target.checked)}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {failure && (
          <p className="mt-3 text-sm text-(--danger)" role="alert">
            {failure}
          </p>
        )}
      </div>
    </section>
  );
}
