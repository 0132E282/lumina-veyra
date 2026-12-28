import { useIdentity } from '@/features/identity/IdentityGate';
import { LogoutButton } from '@/features/settings/LogoutButton';

/** Tài khoản Google đang đăng nhập vào ứng dụng (mục Cài đặt). */
export function IdentityAccount() {
  const identity = useIdentity();
  if (!identity) return null;
  const { email, name, picture } = identity.user;
  return (
    <div className="mt-4 mb-4 flex flex-wrap items-center gap-3 rounded-[13px] border border-(--line) p-4">
      {picture ? (
        <img className="size-10 rounded-full" src={picture} alt="" />
      ) : (
        <span
          className="grid size-10 place-items-center rounded-full bg-(--blue-soft) font-bold text-(--blue)"
          aria-hidden="true"
        >
          {(name || email).charAt(0).toUpperCase()}
        </span>
      )}
      <span className="grid min-w-0 flex-1">
        <strong className="truncate">{name || email}</strong>
        <small className="truncate text-sm">{email}</small>
      </span>
      <LogoutButton logout={identity.signOut} label="Đăng xuất khỏi Lumina Veyra?" />
    </div>
  );
}
