import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { Appearance } from '@/features/settings/Appearance';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { NotificationSettings } from '@/features/inbox/NotificationSettings';
import { ZaloConnect } from '@/features/zalo/Zalo';
import { MessengerConnect } from '@/features/messenger/MessengerConnect';
import { MailConnect } from '@/features/mail/MailConnect';
import { LinkedInConnectForm } from '@/features/linkedin/LinkedInConnectForm';
import { useLinkedInController } from '@/features/linkedin/useLinkedInController';
import { refreshProviders, useAi } from '@/features/ai/aiCli';
import { useAgentContext } from '@/features/agent/agent-context';
import { AI, aiIds, ProviderKeys } from '@/features/ai/ProviderKeys';
import { AccountManager, AccountRow } from '@/features/settings/AccountManager';
import { AgentAppsSettings } from '@/features/settings/AgentAppsSettings';
import { ResourceMonitor } from '@/features/settings/ResourceMonitor';
import '@/features/settings/settings-hover.css';

const services = {
  ...AI,
  gmail: { name: 'Gmail', icon: 'gmail.png' },
  outlook: { name: 'Outlook', icon: 'outlook.svg' },
  zalo: { name: 'Zalo', icon: 'zalo.png' },
  messenger: { name: 'Messenger', icon: 'messenger.svg' },
  page: { name: 'Facebook Page', icon: 'facebook.svg' },
  instagram: { name: 'Instagram', icon: 'instagram.svg' },
  whatsapp: { name: 'WhatsApp', icon: 'whatsapp.svg' },
  facebook: { name: 'Facebook', icon: 'facebook.svg' },
  facebook_groups: { name: 'Facebook Nhóm', icon: 'facebook.svg' },
  linkedin: { name: 'LinkedIn', icon: 'linkedin.png' },
};
type Service = keyof typeof services;
const descriptions: Record<Service, string> = {
  anthropic: 'Soạn kịch bản và chia cảnh', openai: 'Viết nội dung và tạo ảnh', google: 'Tạo nội dung đa phương tiện',
  gmail: 'Đọc, gửi thư và quản lý chữ ký', outlook: 'Mở hộp thư Outlook trên web',
  zalo: 'Nhắn tin cá nhân và trò chuyện nhóm', messenger: 'Trò chuyện với bạn bè trên Facebook',
  page: 'Trả lời tin nhắn của khách hàng', instagram: 'Mở tin nhắn Instagram trên web',
  whatsapp: 'Trò chuyện qua WhatsApp Web', facebook: 'Đăng bài trên trang cá nhân',
  facebook_groups: 'Mở và quản lý nhóm Facebook', linkedin: 'Đăng bài trên LinkedIn',
};
const sites: Partial<Record<Service, string>> = {
  facebook: 'https://www.facebook.com/', facebook_groups: 'https://www.facebook.com/groups/',
  linkedin: 'https://www.linkedin.com/feed/', outlook: 'https://outlook.live.com/mail/',
  instagram: 'https://www.instagram.com/direct/inbox/', whatsapp: 'https://web.whatsapp.com/',
};
const categories: [string, Service[]][] = [
  ['AI Agents', aiIds],
  ['Dịch vụ liên lạc', ['gmail', 'outlook', 'zalo', 'messenger', 'page', 'instagram', 'whatsapp']],
  ['Dịch vụ đăng bài', ['facebook', 'facebook_groups', 'linkedin']],
];

function LinkedInAccounts() {
  const controller = useLinkedInController();
  const dialog = useRef<HTMLDialogElement>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (adding) dialog.current?.showModal(); }, [adding]);
  const close = () => setAdding(false);
  return <>
    <div className="zalo-connection-toolbar"><strong>Tài khoản LinkedIn</strong>
      <button className="button button-primary" onClick={() => setAdding(true)}>Thêm tài khoản</button>
    </div>
    {controller.accounts.map(a => <AccountRow key={a.id} name={a.name || a.id} detail={a.connected ? 'Đã kết nối' : 'Cần đăng nhập lại'}>
      <AccountChatSettings account={'linkedin:' + a.id} name={a.name || a.id} />
      <button className="chat-secondary-button" onClick={() => void controller.removeAccount?.(a.id)}>Gỡ</button>
    </AccountRow>)}
    {controller.error && <p role="alert">{controller.error}</p>}
    {adding && <dialog ref={dialog} className="key-dialog" onCancel={close}><h2>Kết nối LinkedIn</h2>
      <LinkedInConnectForm onDone={close} onCancel={close} /></dialog>}
  </>;
}

function Manage({ id }: { id: Service }) {
  switch (id) {
    case 'gmail': return <MailConnect />;
    case 'zalo': return <ZaloConnect />;
    case 'page': case 'messenger': return <MessengerConnect fanpage={id === 'page'} />;
    case 'linkedin': return <LinkedInAccounts />;
    case 'anthropic': case 'openai': case 'google': return <ProviderKeys provider={id} />;
    default: return <AccountManager service={id} title={services[id].name} />;
  }
}

const menu = [
  [null, 'Kết nối'], ['notifications', 'Thông báo'], ['appearance', 'Giao diện'], ['resources', 'Tài nguyên'],
  ['files', 'Tệp và thư mục'],
] as const;

export function SettingsPage({ initialZalo = false, onBack, onOpenService }: {
  initialZalo?: boolean; onBack: () => void;
  onOpenService: (event: React.MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const [page, setPage] = useState<Service | 'notifications' | 'appearance' | 'resources' | null>(initialZalo ? 'zalo' : null);
  const notifications = page === 'notifications';
  const active = notifications || page === 'appearance' || page === 'resources' ? page : null;
  // Agent chỉ nhận tên mục đang mở; không gửi giá trị cấu hình, tài khoản hay key.
  const sectionName = page === null ? 'Kết nối' : page === 'notifications' ? 'Thông báo' : page === 'appearance' ? 'Giao diện' : page === 'resources' ? 'Tài nguyên' : services[page].name;
  useAgentContext({ id: `settings:${page ?? 'index'}`, title: `Cài đặt · ${sectionName}`, scope: 'settings', summary: () => `Người dùng đang xem mục cài đặt: ${sectionName}. (Giá trị cấu hình không được chia sẻ.)`, quickPrompts: ['Mục này dùng để làm gì?', 'Hướng dẫn thiết lập'] });
  const ai = useAi();
  const anyReady = ai.providers.some(provider => provider.installed);
  useEffect(() => { if (page === null || page in AI) void refreshProviders(); }, [page]);
  return <main className="settings-page">
    <nav className="settings-menu" aria-label="Cài đặt">
      <button type="button" className="settings-back" onClick={onBack}>← Quay lại</button>
      <h2 className="settings-heading"><Icon name="settings" size={18} /> Cài đặt</h2>
      {menu.map(([id, name]) =>
        <button key={name} type="button" className={'settings-item' + (id === active ? ' active' : '')}
          disabled={id === 'files'} aria-current={id === active ? 'page' : undefined}
          onClick={() => { if (id !== 'files') setPage(id); }}>{name}</button>)}
    </nav>
    <section key={page ?? 'index'} className="settings-content" aria-labelledby={notifications ? 'notifications-title' : 'account-title'}>
      {notifications ? <NotificationSettings /> : page === 'appearance' ? <Appearance /> : page === 'resources' ? <ResourceMonitor /> : page ? <div className="zalo-connection-page">
        <button className="settings-back" type="button" onClick={() => setPage(null)}>← Kết nối</button>
        <div className="zalo-connection-header"><span className="brand-icon"><img src={'/brand-icons/' + services[page].icon} alt="" /></span>
          <h1 id="account-title">{services[page].name}</h1></div>
        <Manage id={page} />
        {sites[page] &&
          <a className="service-browser" href={sites[page]} target="_blank" rel="noreferrer" onClick={e => onOpenService(e, page)}>Mở trên trình duyệt ↗</a>}
      </div> : <>
        <h1 id="account-title">Kết nối</h1>
        <p className="ai-connection-status" role="status"><span className={'connect-status-dot' + (anyReady ? ' ok' : '')} aria-hidden="true" />{anyReady ? 'AI: đã có key / đã kết nối' : 'AI: chưa có key, hãy kết nối một dịch vụ AI bên dưới'}</p>
        {categories.map(([title, ids]) => <section key={title} className="service-category"><h2>{title}</h2>
          <div className="settings-card-grid">{ids.map(id => <button key={id} type="button" className="service-tile" onClick={() => setPage(id)}>
            <img src={'/brand-icons/' + services[id].icon} alt="" /><span><strong>{services[id].name}</strong><small>{descriptions[id]}</small></span>
            <b aria-hidden="true">›</b>
          </button>)}</div>
        </section>)}
        <AgentAppsSettings />
      </>}
    </section>
  </main>;
}
