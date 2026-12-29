import { Icon, type IconName } from '@/components/Icon';
import type { ReactNode } from 'react';

/** `icon` is the path of a brand logo (starts with "/"); `iconName` is one of the app's line icons. `action` is the one thing to do next. */
export function ConversationEmpty({
  icon,
  iconName,
  title,
  children,
  action,
}: {
  icon?: string;
  iconName?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center p-6 text-center text-[#667085]">
      <EmptyIcon icon={icon} iconName={iconName} />
      <h2 className="m-[18px_0_6px] text-xl text-[#344054] dark:text-(--ink)">{title}</h2>
      {children && <p className="m-0 max-w-[360px] text-[15px] leading-normal">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function EmptyIcon({ icon, iconName }: { icon?: string; iconName?: IconName }) {
  if (!icon && !iconName) return null;
  const logo = icon?.startsWith('/');
  return (
    <span
      className={
        'grid place-items-center rounded-full text-[28px] [&_svg]:block ' +
        (logo
          ? 'size-[76px] bg-white shadow-[0_1px_2px_rgb(16_24_40/8%),0_4px_14px_rgb(16_24_40/8%)] [&_img]:block [&_img]:size-[38px] [&_img]:object-contain'
          : 'size-16 bg-[#eaf2ff] text-[#0068ff]')
      }
      aria-hidden="true"
    >
      {logo ? <img src={icon} alt="" /> : iconName ? <Icon name={iconName} size={30} /> : icon}
    </span>
  );
}
