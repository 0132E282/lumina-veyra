import { Icon, type IconName } from '@/components/Icon';
import { setMailFolder, useMail, type MailFolder } from '@/features/mail/mailStore';

const FOLDERS: { id: MailFolder; label: string; icon: IconName }[] = [
  { id: 'inbox', label: 'Hộp thư đến', icon: 'mail' },
  { id: 'drafts', label: 'Thư nháp', icon: 'file' },
  { id: 'sent', label: 'Đã gửi', icon: 'plane' },
  { id: 'spam', label: 'Thư rác', icon: 'info' },
  { id: 'trash', label: 'Thùng rác', icon: 'trash' },
];

const navBase = 'flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left text-[13px] dark:hover:bg-(--raised) dark:hover:text-(--blue) [&_span]:truncate dark:[&_span]:text-(--muted)';
const navIdle = ' bg-transparent text-[#475467] hover:bg-[#f2f4f7] dark:text-(--ink)';
const navActive = ' bg-[#eaf2ff] font-semibold text-[#175cd3] dark:bg-(--blue-soft) dark:text-(--blue)';

// Folders of the mail accounts, listed under "Mail" in the inbox navigation (only once an account is connected).
export function MailFolders() {
  const { folder, accounts } = useMail();
  if (accounts.length === 0) return null; // no mail account, no folders to show
  return <div className="mt-1.5 grid gap-0.5 border-t border-[#eaecf0] pt-1.5" role="group" aria-label="Thư mục thư">
    {FOLDERS.map((item) => <button type="button" key={item.id} className={navBase + (folder === item.id ? navActive : navIdle)} aria-pressed={folder === item.id} onClick={() => void setMailFolder(item.id)}><Icon name={item.icon} size={16} /><span>{item.label}</span></button>)}
  </div>;
}
