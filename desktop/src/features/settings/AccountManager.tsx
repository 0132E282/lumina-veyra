import { appConfig } from '../../shared/config.ts';
import { SHOPS } from '@/features/chat/shopping';
import { confirmDialog } from '@/shared/confirm';
import { ui } from '@/components/ui';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke as cliInvoke } from '@/shared/cliBridge';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
const row =
  'flex flex-wrap items-center gap-4 rounded-xl border border-[#e4e7ec] bg-white p-5 mb-2.5 [&+&]:mt-3 [&_button]:min-h-11! [&_button]:flex-none [&_button]:text-[15px]! max-[600px]:[&_button]:w-full dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) [&_[data-avatar]]:size-11 [&_[data-avatar]]:flex-none';
const brandIcon =
  'inline-flex size-[50px] flex-none items-center justify-center rounded-[14px] border border-[#e2e6ec] bg-white text-[20px] font-extrabold text-[#1765dc] [&_img]:size-7 [&_img]:object-contain';
const avatarCls =
  'grid size-14 flex-none place-items-center overflow-hidden rounded-full bg-[#eaf2ff] text-[22px] font-bold text-[#175cd3] [&_img]:size-full [&_img]:object-cover';
const info =
  'grid min-w-0 flex-[1_1_175px] gap-[5px] [overflow-wrap:anywhere] [&_strong]:text-[17px] [&_strong]:text-[#101828] [&_strong]:[overflow-wrap:anywhere] dark:[&_strong]:text-(--ink) [&_span]:flex [&_span]:items-center [&_span]:gap-[7px] [&_span]:text-[15px] [&_span]:text-[#475467] [&_span]:[overflow-wrap:anywhere] dark:[&_span]:text-(--ink) [&_small]:text-sm [&_small]:text-[#667085] dark:[&_small]:text-(--muted) [&_i]:size-2 [&_i]:rounded-full [&_i]:bg-[#98a2b3] [&_i.connected]:bg-[#12b76a] [&_.ai-usage]:text-sm [&_.ai-usage]:text-(--muted) dark:[&_.ai-usage]:text-(--ink)';
// Shopee/ShopeeFood mở bằng trình duyệt mặc định (Shopee chặn Trình duyệt Lumina ở trang xác minh); app không đọc được phiên đó.
const EXTERNAL_SITES: Record<string, string> = {
  shopee: appConfig.urls.shopeeHome,
  shopeefood: appConfig.urls.shopeeFoodHome,
};
// Nút chính trong thanh công cụ.
const toolBtn =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-lg border-0 bg-(--blue) px-3.5 py-[9px] text-[16px] font-semibold text-white hover:bg-(--blue-dark) disabled:cursor-not-allowed disabled:opacity-50 dark:bg-(--blue-dark) dark:hover:bg-(--blue-dark)';
export const toolbar =
  'mb-3.5 flex flex-wrap items-center justify-between gap-3 [&>strong]:text-[18px] [&>strong]:leading-[1.4]';
const createForm =
  'mb-3.5 flex flex-wrap items-end gap-3 rounded-xl bg-[#f6f9ff] p-4 dark:bg-(--raised) [&_label]:grid [&_label]:flex-[1_1_200px] [&_label]:gap-[7px] [&_label]:text-sm [&_input]:min-h-[38px] [&_input]:min-w-0 [&_input]:rounded-lg [&_input]:border [&_input]:border-[#cbd5e4] [&_input]:bg-white [&_input]:p-[9px] dark:[&_input]:border-(--line) dark:[&_input]:bg-(--raised) [&_small]:basis-full [&_small]:leading-normal [&_small]:text-[#546580] dark:[&_small]:text-(--muted)';
const empty =
  'rounded-xl border border-dashed border-[#d0d5dd] px-6 py-20 text-center text-[#667085] max-[600px]:px-5 max-[600px]:py-12 dark:border-(--line) dark:bg-(--raised) [&_h2]:text-[23px] [&_h2]:leading-[1.35] [&_h2]:text-[#101828] dark:[&_h2]:text-(--ink) [&_p]:mx-auto [&_p]:my-3 [&_p]:max-w-[62ch] [&_p]:text-[17px] [&_p]:leading-[1.6] [&_p]:text-[#475467]';
export const actions = 'flex flex-wrap items-center gap-2';

export function AccountRow({
  name,
  detail,
  children,
  icon,
  avatar,
  label,
  extra,
}: {
  name: string;
  detail: string;
  icon?: string;
  avatar?: ReactNode;
  label?: string;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className={row} aria-label={label}>
      {avatar ??
        (icon ? (
          <span className={brandIcon}>
            <img src={'/brand-icons/' + icon} alt="" />
          </span>
        ) : (
          <span className={avatarCls} aria-hidden="true">
            {Array.from(name)[0]?.toUpperCase()}
          </span>
        ))}
      <div className={info}>
        <strong>{name}</strong>
        <span>{detail}</span>
        {extra}
      </div>
      {children}
    </article>
  );
}

// Instagram confirmation is sourced from the native web-session check; only this local flag is persisted here.
type WebProfile = {
  id: string;
  name: string;
  loggedOut?: boolean;
  loginConfirmed?: boolean;
  mcpLoginConfirmed?: boolean;
  playwright?: boolean;
  instagramVerified?: boolean;
  account?: { name: string; at: number };
};
function readProfiles(key: string): WebProfile[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    return rows.filter(
      (webProfile: WebProfile) => typeof webProfile?.name === 'string' && /^[a-f0-9]{32}$/.test(webProfile.id),
    );
  } catch {
    return [];
  }
}

export function AccountManager({
  service,
  title,
  children,
  add,
  prefix,
  icon,
  addLabel = 'Thêm tài khoản',
  hideToolbar = false,
}: {
  service: string;
  title: string;
  icon?: string;
  children?: ReactNode;
  add?: ReactNode;
  prefix?: ReactNode;
  addLabel?: string;
  /** Ẩn tiêu đề và nút thêm hồ sơ web riêng khi nơi gọi đã có một nút thêm tài khoản duy nhất (danh sách hồ sơ đã có vẫn hiện). */ hideToolbar?: boolean;
}) {
  const key = 'veyra.web.accounts.' + service;
  const [profiles, setProfiles] = useState(() => readProfiles(key));
  const [form, setForm] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');
  const [link, setLink] = useState<{ id: string; code: string } | null>(null);
  const [opening, setOpening] = useState(false);
  const [loginConfirmationId, setLoginConfirmationId] = useState<string | null>(null);
  const openingRef = useRef(false);
  const pendingProfile = useRef<{ id: string; name: string } | null>(null);
  const [instagramCheck, setInstagramCheck] = useState<{ id: string; name: string } | null>(null);
  const [instagramStatus, setInstagramStatus] = useState<
    'idle' | 'waiting' | 'closed' | 'unverified' | 'login_required'
  >('idle');
  const instagramVersion = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const usesShoppingMcp = service === 'tiktok' || service === 'tiktokshop';
  const confirmationField = usesShoppingMcp ? 'mcpLoginConfirmed' : 'loginConfirmed';
  const isShop = !usesShoppingMcp && service in SHOPS;
  const external = Object.hasOwn(EXTERNAL_SITES, service);
  const usesServiceProfile = !isShop && !external && service !== 'messenger';
  useEffect(() => {
    if (form) input.current?.focus();
  }, [form]);
  function store(rows: WebProfile[]) {
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      if (usesShoppingMcp) window.dispatchEvent(new Event('lumina-shopping-profiles-changed'));
      setProfiles(rows);
      return true;
    } catch {
      setError('Không lưu được danh sách hồ sơ trên máy.');
      return false;
    }
  }
  useEffect(() => {
    if (service !== 'instagram' || !instagramCheck) return;
    let active = true;
    let busy = false;
    const version = instagramVersion.current;
    function confirmInstagramSession(instagramCheck: { id: string; name: string }) {
      const rows = readProfiles(key);
      const existing = rows.some((row) => row.id === instagramCheck.id);
      const next = existing
        ? rows.map((row) =>
            row.id === instagramCheck.id ? { ...row, instagramVerified: true, loggedOut: false } : row,
          )
        : [...rows, { ...instagramCheck, instagramVerified: true }];
      if (store(next)) {
        pendingProfile.current = null;
        setInstagramStatus('idle');
        setInstagramCheck(null);
      }
    }
    function rejectInstagramSession(instagramCheck: { id: string }) {
      const rows = readProfiles(key);
      const wasConfirmed = rows.some((row) => row.id === instagramCheck.id && (row.instagramVerified || row.loggedOut));
      if (rows.some((row) => row.id === instagramCheck.id && row.instagramVerified))
        store(
          rows.map((row) =>
            row.id === instagramCheck.id ? { ...row, instagramVerified: false, loggedOut: true } : row,
          ),
        );
      setInstagramStatus(wasConfirmed ? 'login_required' : 'waiting');
    }
    function applyInstagramStatus(status: string, profile: { id: string; name: string }) {
      const actions = new Map<string, () => void>([
        ['authenticated', () => confirmInstagramSession(profile)],
        ['login_required', () => rejectInstagramSession(profile)],
        ['waiting', () => setInstagramStatus('waiting')],
        ['closed', () => finishInstagramCheck('closed')],
      ]);
      const action = actions.get(status);
      if (action) action();
      else finishInstagramCheck('unverified');
    }
    function finishInstagramCheck(status: 'closed' | 'unverified') {
      setInstagramStatus(status);
      setInstagramCheck(null);
    }
    async function check() {
      if (busy || !instagramCheck) return;
      busy = true;
      try {
        const status = await invoke<string>('instagram_profile_status', { id: instagramCheck.id });
        if (!active || version !== instagramVersion.current) return;
        applyInstagramStatus(status, instagramCheck);
      } catch {
        if (active && version === instagramVersion.current) {
          setInstagramStatus('unverified');
          setInstagramCheck(null);
        }
      } finally {
        busy = false;
      }
    }
    void check();
    const timer = setInterval(() => void check(), 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [instagramCheck, key, service]);
  async function launchProfileWindow(id: string, playwright: boolean, targetService: string) {
    // The Lumina browser profile is run by the CLI; web view profiles need the native app.
    if (targetService === 'messenger' && playwright) await cliInvoke('messenger_web_profile_open', { id });
    else if (usesShoppingMcp && targetService === service)
      await cliInvoke('shop_mcp_open', { shop: service, accountId: id });
    else if (Object.hasOwn(EXTERNAL_SITES, targetService))
      await invoke('open_external_link', { url: EXTERNAL_SITES[targetService] });
    // Sàn mua sắm đăng nhập trong Trình duyệt Lumina để trợ lý thao tác được trên đúng tài khoản.
    else if (targetService in SHOPS) await cliInvoke('shop_browser_open', { shop: targetService, id });
    else await invoke('open_service_profile', { service: targetService, id, playwright });
  }
  function updateLoginConfirmation(id: string, targetService: string) {
    if (usesServiceProfile && service !== 'instagram' && targetService === service) {
      const rows = readProfiles(key).map((row) =>
        row.id === id ? { ...row, [confirmationField]: false, loggedOut: false } : row,
      );
      if (!store(rows)) return false;
      setLoginConfirmationId(id);
    } else if (
      !usesServiceProfile &&
      service !== 'instagram' &&
      profiles.some((row) => row.id === id && row.loggedOut)
    ) {
      store(profiles.map((row) => (row.id === id ? { ...row, loggedOut: false } : row)));
    }
    return true;
  }
  function beginInstagramCheck(id: string) {
    if (service === 'instagram') {
      const profile =
        pendingProfile.current?.id === id ? pendingProfile.current : readProfiles(key).find((row) => row.id === id);
      if (profile) {
        setInstagramStatus('waiting');
        setInstagramCheck({ id: profile.id, name: profile.name });
      }
    }
  }
  async function open(id: string, playwright = false, targetService = service): Promise<boolean> {
    if (openingRef.current) return false;
    if (service === 'instagram') {
      instagramVersion.current++;
      setInstagramCheck(null);
      setInstagramStatus('idle');
    }
    openingRef.current = true;
    setOpening(true);
    setError('');
    try {
      await launchProfileWindow(id, playwright, targetService);
      if (!updateLoginConfirmation(id, targetService)) return false;
      beginInstagramCheck(id);
      return true;
    } catch (error) {
      setError(typeof error === 'string' && error ? error : 'Không mở được cửa sổ đăng nhập. Hãy thử lại.');
      return false;
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }
  async function createProfile(profileName = name.trim()) {
    if (!profileName || openingRef.current) return;
    let profile = pendingProfile.current;
    if (!profile || profile.name !== profileName) {
      profile = { id: crypto.randomUUID().replaceAll('-', ''), name: profileName };
      if (service !== 'instagram' && !store([...profiles, { ...profile, playwright: service === 'messenger' }])) return;
      pendingProfile.current = profile;
    }
    if (await open(profile.id, service === 'messenger')) {
      if (service !== 'instagram') pendingProfile.current = null;
      setName('');
      setForm(false);
    }
  }
  function addInstagramProfile() {
    const used = new Set(readProfiles(key).map((profile) => profile.name.trim().toLocaleLowerCase()));
    let number = 1;
    while (used.has(`hồ sơ instagram ${number}`)) number++;
    void createProfile(pendingProfile.current?.name ?? `Hồ sơ Instagram ${number}`);
  }
  function saveName() {
    const next = renaming?.name.trim();
    if (!renaming || !next) return;
    if (store(profiles.map((row) => (row.id === renaming.id ? { ...row, name: next } : row)))) setRenaming(null);
  }
  // Tên đọc từ Chrome qua tiện ích; chỉ là thông tin tại thời điểm đọc, không phải trạng thái kết nối.
  async function readAccount(id: string) {
    setError('');
    try {
      const code = await invoke<string>('shop_link_start');
      setLink({ id, code });
      const account = { name: await invoke<string>('shop_link_wait'), at: Date.now() };
      if (store(readProfiles(key).map((row) => (row.id === id ? { ...row, account } : row)))) setLink(null);
    } catch (error) {
      setLink(null);
      setError(typeof error === 'string' && error ? error : 'Không đọc được tên tài khoản.');
    }
  }
  function addShopProfile() {
    const used = new Set(readProfiles(key).map((profile) => profile.name));
    let number = 1;
    while (used.has(`Tài khoản ${number}`)) number++;
    void createProfile(pendingProfile.current?.name ?? `Tài khoản ${number}`);
  }
  function profileDetail(row: WebProfile) {
    if (row.loggedOut)
      return usesServiceProfile
        ? 'Đã xóa phiên web lưu trong Lumina · dịch vụ có thể còn đăng nhập ở nơi khác'
        : 'Đã đăng xuất';
    if (external)
      return row.account
        ? `Shopee: ${row.account.name} · Đọc từ Chrome lúc ${new Date(row.account.at).toLocaleString('vi-VN')}`
        : 'Tên lưu trong Lumina · Chưa xác nhận đăng nhập';
    if (service === 'instagram') return 'Đã xác nhận trước đó · Hồ sơ web riêng';
    return profileSessionLabel(row);
  }
  function profileSessionLabel(row: WebProfile) {
    if (usesServiceProfile)
      return row[confirmationField] === true
        ? 'Đã đăng nhập · do bạn xác nhận trong Lumina'
        : 'Hồ sơ web riêng · chưa xác nhận trạng thái đăng nhập';
    return row.playwright || isShop ? 'Hồ sơ Trình duyệt Lumina riêng' : 'Hồ sơ web riêng';
  }

  function serviceActions(row: WebProfile) {
    return service === 'instagram' && row.instagramVerified && !row.loggedOut ? (
      <LogoutButton
        label="Xóa phiên web riêng đã lưu trong Lumina?"
        logout={async () => {
          await invoke('logout_service_profile', { service, id: row.id });
          store(
            readProfiles(key).map((item) =>
              item.id === row.id ? { ...item, instagramVerified: false, loggedOut: true } : item,
            ),
          );
        }}
      />
    ) : service !== 'instagram' && row[confirmationField] === true && !row.loggedOut ? (
      <LogoutButton
        label="Xóa phiên web riêng đã lưu trong Lumina?"
        logout={async () => {
          if (usesShoppingMcp) await cliInvoke('shop_mcp_logout', { shop: service, accountId: row.id });
          else await invoke('logout_service_profile', { service, id: row.id });
          setLoginConfirmationId((current) => (current === row.id ? null : current));
          store(
            readProfiles(key).map((item) =>
              item.id === row.id ? { ...item, [confirmationField]: false, loggedOut: true } : item,
            ),
          );
        }}
      />
    ) : loginConfirmationId === row.id && service !== 'instagram' && !row.loggedOut ? (
      <button
        type="button"
        className={ui.btnSecondary}
        onClick={() => {
          if (
            store(
              readProfiles(key).map((item) =>
                item.id === row.id ? { ...item, [confirmationField]: true, loggedOut: false } : item,
              ),
            )
          )
            setLoginConfirmationId(null);
        }}
      >
        Đã đăng nhập
      </button>
    ) : (
      <button type="button" className={ui.btnSecondary} disabled={opening} onClick={() => void open(row.id)}>
        Đăng nhập
      </button>
    );
  }
  function browserActions(row: WebProfile) {
    return (
      <>
        <button
          type="button"
          className={ui.btnSecondary}
          disabled={opening}
          onClick={() => void open(row.id, row.playwright)}
        >
          {row.loggedOut ? 'Đăng nhập' : 'Mở'}
        </button>
        {external && (
          <button type="button" className={ui.btnSecondary} onClick={() => setRenaming({ id: row.id, name: row.name })}>
            Đổi tên
          </button>
        )}
        {service === 'shopee' && (
          <button
            type="button"
            className={ui.btnSecondary}
            disabled={!isTauri() || !!link}
            onClick={() => void readAccount(row.id)}
          >
            Lấy tên từ Chrome
          </button>
        )}
        {service === 'facebook' && (
          <button
            type="button"
            className={ui.btnSecondary}
            disabled={opening}
            onClick={() => void open(row.id, false, 'facebook_groups_shared')}
          >
            Mở Nhóm
          </button>
        )}
      </>
    );
  }
  function renderProfileActions() {
    return (
      !hideToolbar && (
        <div className={toolbar}>
          <strong>Tài khoản {title}</strong>
          <div className={actions}>
            {add}
            <button
              type="button"
              className={toolBtn}
              disabled={!isTauri() || opening}
              onClick={() => {
                if (service === 'instagram') {
                  const existing = pendingProfile.current ?? readProfiles(key)[0];
                  if (existing) void open(existing.id);
                  else addInstagramProfile();
                  return;
                }
                if (isShop) {
                  const existing = readProfiles(key)[0];
                  if (existing) void open(existing.id);
                  else addShopProfile();
                  return;
                }
                pendingProfile.current = null;
                setForm(!form);
              }}
            >
              {opening && (service === 'instagram' || isShop)
                ? 'Đang mở…'
                : form
                  ? 'Hủy'
                  : service === 'instagram' || isShop
                    ? 'Đăng nhập'
                    : addLabel}
            </button>
            {service === 'instagram' && profiles.some((profile) => profile.instagramVerified) && (
              <button
                type="button"
                className={ui.btnSecondary}
                disabled={!isTauri() || opening}
                onClick={addInstagramProfile}
              >
                Đăng nhập tài khoản khác
              </button>
            )}
          </div>
        </div>
      )
    );
  }

  function renderProfileNameForm() {
    return (
      form &&
      !hideToolbar && (
        <form
          className={createForm}
          onSubmit={(event) => {
            event.preventDefault();
            void createProfile();
          }}
        >
          <label className="focus-within:outline-none">
            Tên hồ sơ
            <input
              ref={input}
              disabled={opening}
              value={name}
              maxLength={64}
              placeholder="Ví dụ Công việc"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button type="submit" className={toolBtn} disabled={!name.trim() || opening}>
            {opening ? 'Đang mở…' : 'Đăng nhập'}
          </button>
          <small>
            {service === 'messenger' || usesShoppingMcp || service === 'whatsapp'
              ? 'Mở Trình duyệt Lumina riêng cho tài khoản này.'
              : 'Đăng nhập trong cửa sổ web riêng cho tài khoản này.'}{' '}
            Phiên chỉ dùng trên trang của dịch vụ; Lumina không gửi mật khẩu.
          </small>
        </form>
      )
    );
  }

  function renderProfileNotice() {
    return (
      service === 'instagram' &&
      instagramStatus !== 'idle' && (
        <p role="status" className="my-2 text-sm text-(--muted)">
          {instagramStatus === 'closed'
            ? 'Cửa sổ đã đóng; chưa xác nhận đăng nhập.'
            : instagramStatus === 'login_required'
              ? 'Phiên Instagram cần đăng nhập lại.'
              : instagramStatus === 'unverified'
                ? 'Chưa xác minh được phiên Instagram. Hãy nhấn Đăng nhập để thử lại.'
                : 'Đang chờ đăng nhập Instagram.'}
        </p>
      )
    );
  }

  function renderProfileStatus() {
    return (
      <>
        {external && (
          <p className="m-0 mb-3.5 text-sm text-(--muted)">
            {title} mở bằng trình duyệt mặc định của máy. Lumina không đọc được tài khoản bạn đăng nhập ở đó và không
            xác nhận là đã kết nối.
          </p>
        )}
        {renderProfileNameForm()}
        {opening && (
          <p role="status" className="my-2 text-sm text-(--muted)">
            Đang mở cửa sổ đăng nhập…
          </p>
        )}
        {renderProfileNotice()}
        {error && (
          <p role="alert" className="m-0 my-3 text-sm text-[#b42318]">
            {error}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      {renderProfileActions()}
      {renderProfileStatus()}
      {link && (
        <p role="status" className="my-2 text-sm [overflow-wrap:anywhere] text-(--muted)">
          Mở tab shopee.vn trong Chrome, bấm tiện ích “Lumina · Shopee” và dán mã (hết hạn sau 3 phút):{' '}
          <code className="select-all">{link.code}</code>
        </p>
      )}
      {prefix}
      {profiles
        .filter((row) => service !== 'instagram' || row.instagramVerified)
        .map((row) =>
          renaming?.id === row.id ? (
            <form
              key={row.id}
              className={createForm}
              onSubmit={(event) => {
                event.preventDefault();
                saveName();
              }}
            >
              <label>
                Tên hồ sơ
                <input
                  autoFocus
                  value={renaming.name}
                  maxLength={64}
                  onChange={(event) => setRenaming({ id: row.id, name: event.target.value })}
                />
              </label>
              <button type="submit" className={toolBtn} disabled={!renaming.name.trim()}>
                Lưu
              </button>
              <button type="button" className={ui.btnSecondary} onClick={() => setRenaming(null)}>
                Hủy
              </button>
            </form>
          ) : (
            <AccountRow
              icon={icon}
              key={row.id}
              name={row.name}
              extra={
                loginConfirmationId === row.id && service !== 'instagram' ? (
                  <small>
                    Đăng nhập trong cửa sổ riêng, rồi xác nhận tại đây để Lumina lưu trạng thái bạn khai báo.
                  </small>
                ) : null
              }
              detail={profileDetail(row)}
            >
              {usesServiceProfile ? serviceActions(row) : browserActions(row)}
              {service === 'messenger' && !row.loggedOut && (
                <LogoutButton
                  label="Xóa phiên web trên máy này?"
                  logout={async () => {
                    const { native } = await cliInvoke<{ native: boolean }>('logout_messenger', { id: row.id });
                    if (native) await invoke('logout_messenger', { id: row.id });
                    store(readProfiles(key).map((item) => (item.id === row.id ? { ...item, loggedOut: true } : item)));
                  }}
                />
              )}
              {!usesServiceProfile && (
                <button
                  type="button"
                  className={ui.btnSecondary}
                  onClick={async () => {
                    if (
                      await confirmDialog(
                        'Gỡ hồ sơ khỏi danh sách? Hãy đăng xuất trong cửa sổ dịch vụ trước. Dữ liệu phiên web vẫn còn trên máy.',
                      )
                    ) {
                      if (service === 'instagram') {
                        if (pendingProfile.current?.id === row.id) pendingProfile.current = null;
                        if (instagramCheck?.id === row.id) {
                          instagramVersion.current++;
                          setInstagramCheck(null);
                          setInstagramStatus('idle');
                        }
                      }
                      store(profiles.filter((webProfile) => webProfile.id !== row.id));
                    }
                  }}
                >
                  Gỡ
                </button>
              )}
            </AccountRow>
          ),
        )}
      {!profiles.some((row) => service !== 'instagram' || row.instagramVerified) && !prefix && !form && (
        <div className={empty}>
          <h2>Chưa có tài khoản</h2>
          {!isTauri() && <p>Mở ứng dụng desktop để quản lý hồ sơ riêng.</p>}
        </div>
      )}
      {children}
    </>
  );
}
