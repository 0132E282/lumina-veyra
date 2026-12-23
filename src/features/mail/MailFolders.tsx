import { Icon, type IconName } from '@/components/Icon';
import { setMailFolder, useMail, type MailFolder } from '@/features/mail/mailStore';

const FOLDERS: { id: MailFolder; label: string; icon: IconName }[] = [
  { id: 'inbox', label: 'Hộp thư đến', icon: 'mail' },
  { id: 'drafts', label: 'Thư nháp', icon: 'file' },
  { id: 'sent', label: 'Đã gửi', icon: 'plane' },
  { id: 'spam', label: 'Thư rác', icon: 'info' },
  { id: 'trash', label: 'Thùng rác', icon: 'trash' },
];

// Folders of the mail accounts, listed under "Mail" in the inbox navigation (only once an account is connected).
export function MailFolders() {
  const { folder, accounts } = useMail();
  if (accounts.length === 0) return null; // no mail account, no folders to show
  return <div className="unified-nav-folders" role="group" aria-label="Thư mục thư">
    {FOLDERS.map((item) => <button type="button" key={item.id} className={'unified-nav-account' + (folder === item.id ? ' active' : '')} aria-pressed={folder === item.id} onClick={() => void setMailFolder(item.id)}><Icon name={item.icon} size={16} /><span>{item.label}</span></button>)}
  </div>;
}
