import { useIdentity } from '@/features/identity/IdentityGate';
import { LogoutButton } from '@/features/settings/LogoutButton';

const muted = 'text-[#667085] dark:text-(--muted)';

/** Ảnh đại diện Google, hoặc chữ cái đầu khi tài khoản không có ảnh. */
export function IdentityAvatar({ className }: { className: string }) {
  const user = useIdentity()?.user;
  if (!user) return null;
  return user.picture ? (
    <img className={className + ' flex-none rounded-full'} src={user.picture} alt="" />
  ) : (
    <span
      className={className + ' grid flex-none place-items-center rounded-full bg-(--blue-soft) font-bold text-(--blue)'}
      aria-hidden="true"
    >
      {(user.name || user.email).charAt(0).toUpperCase()}
    </span>
  );
}

/** Nội dung popup tài khoản: tài khoản Google đang đăng nhập vào ứng dụng và nút đăng xuất. */
export function IdentityAccount() {
  const identity = useIdentity();
  if (!identity) return null;
  const { email, name } = identity.user;
  return (
    <div className="divide-y divide-(--line)">
      <div className="flex items-center gap-3 p-4">
        <IdentityAvatar className="size-11" />
        <div className="grid min-w-0 flex-1">
          <strong className="truncate text-sm">{name || email}</strong>
          <span className={'truncate text-[13px] ' + muted} title={email}>
            {email}
          </span>
        </div>
      </div>
      <div className="grid p-3">
        <LogoutButton logout={identity.signOut} label="Đăng xuất khỏi Lumina Veyra?" />
      </div>
    </div>
  );
}
