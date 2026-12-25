import { ui } from '@/components/ui';
import { LogoutButton } from '@/features/settings/LogoutButton';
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

type WebProfile = { id: string; name: string; loggedOut?: boolean; playwright?: boolean };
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
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const pendingProfile = useRef<{ id: string; name: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (form) input.current?.focus();
  }, [form]);
  function store(rows: WebProfile[]) {
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      setProfiles(rows);
      return true;
    } catch {
      setError('Không lưu được danh sách hồ sơ trên máy.');
      return false;
    }
  }
  async function open(id: string, playwright = false): Promise<boolean> {
    if (openingRef.current) return false;
    openingRef.current = true;
    setOpening(true);
    setError('');
    try {
      await invoke('open_service_profile', { service, id, playwright });
      if (profiles.some((row) => row.id === id && row.loggedOut)) {
        store(profiles.map((row) => (row.id === id ? { ...row, loggedOut: false } : row)));
      }
      if (service === 'instagram' && pendingProfile.current?.id === id) pendingProfile.current = null;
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
      if (!store([...profiles, { ...profile, playwright: service === 'messenger' }])) return;
      pendingProfile.current = profile;
    }
    if (await open(profile.id, service === 'messenger')) {
      pendingProfile.current = null;
      setName('');
      setForm(false);
    }
  }
  return (
    <>
      {!hideToolbar && (
        <div className={toolbar}>
          <strong>Tài khoản {title}</strong>
          <div className={actions}>
            {add}
            <button type="button" className={toolBtn} disabled={!isTauri() || opening} onClick={() => {
              if (service === 'instagram') {
                const used = new Set(readProfiles(key).map((profile) => profile.name.trim().toLocaleLowerCase()));
                let number = 1;
                while (used.has(`hồ sơ instagram ${number}`)) number++;
                void createProfile(pendingProfile.current?.name ?? `Hồ sơ Instagram ${number}`);
                return;
              }
              pendingProfile.current = null;
              setForm(!form);
            }}>
              {opening && service === 'instagram' ? 'Đang mở…' : form ? 'Hủy' : service === 'instagram' ? 'Đăng nhập' : addLabel}
            </button>
          </div>
        </div>
      )}
      {form && !hideToolbar && (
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
            {service === 'messenger' ? 'Mở Trình duyệt Lumina riêng.' : 'Đăng nhập trực tiếp trong cửa sổ riêng.'} Phiên
            web này chỉ dùng trên trang của dịch vụ.
          </small>
        </form>
      )}
      {opening && <p role="status" className="my-2 text-sm text-(--muted)">Đang mở cửa sổ đăng nhập…</p>}
      {error && (
        <p role="alert" className="m-0 my-3 text-sm text-[#b42318]">
          {error}
        </p>
      )}
      {prefix}
      {profiles.map((row) => (
        <AccountRow
          icon={icon}
          key={row.id}
          name={row.name}
          detail={
            row.loggedOut ? 'Đã đăng xuất' : row.playwright ? 'Hồ sơ Trình duyệt Lumina riêng' : 'Hồ sơ web riêng'
          }
        >
          <button type="button" className={ui.btnSecondary} disabled={opening} onClick={() => void open(row.id, row.playwright)}>
            {row.loggedOut ? 'Đăng nhập' : 'Mở'}
          </button>
          {service === 'messenger' && !row.loggedOut && (
            <LogoutButton
              label="Xóa phiên web trên máy này?"
              logout={async () => {
                await invoke('logout_messenger', { id: row.id });
                store(readProfiles(key).map((item) => (item.id === row.id ? { ...item, loggedOut: true } : item)));
              }}
            />
          )}
          <button
            type="button"
            className={ui.btnSecondary}
            onClick={() => {
              if (
                window.confirm(
                  'Gỡ hồ sơ khỏi danh sách? Hãy đăng xuất trong cửa sổ dịch vụ trước. Dữ liệu phiên web vẫn còn trên máy.',
                )
              ) {
                if (service === 'instagram' && pendingProfile.current?.id === row.id) pendingProfile.current = null;
                store(profiles.filter((webProfile) => webProfile.id !== row.id));
              }
            }}
          >
            Gỡ
          </button>
        </AccountRow>
      ))}
      {!profiles.length && !prefix && !form && (
        <div className={empty}>
          <h2>Chưa có tài khoản</h2>
          {!isTauri() && <p>Mở ứng dụng desktop để quản lý hồ sơ riêng.</p>}
        </div>
      )}
      {children}
    </>
  );
}
