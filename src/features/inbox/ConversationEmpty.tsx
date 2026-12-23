import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/Icon';

/** `icon` is the path of a brand logo (starts with "/"); `iconName` is one of the app's line icons. `action` is the one thing to do next. */
export function ConversationEmpty({ icon, iconName, title, children, action }: { icon?: string; iconName?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  const logo = icon?.startsWith('/');
  return <div className="conversation-empty">
    {(icon || iconName) && <span className={'conversation-empty-icon' + (logo ? ' brand' : '')} aria-hidden="true">{logo ? <img src={icon} alt="" /> : iconName ? <Icon name={iconName} size={30} /> : icon}</span>}
    <h2>{title}</h2>
    {children && <p>{children}</p>}
    {action && <div className="conversation-empty-action">{action}</div>}
  </div>;
}
