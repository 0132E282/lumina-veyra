import { CliConnectionSettings } from './CliConnection';
import { LogoutButton } from './LogoutButton';
import { appConfig } from '../../shared/config.ts';
import { setAppOn, useAppsOff } from '@/features/settings/app-switch';
import { SHOPS } from '@/features/chat/shopping';
import { AgentProfileSettings } from '@/features/settings/AgentProfileSettings';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useAgentContext } from '@/features/agent/agent-context';
import { refreshProviders, useAi } from '@/features/ai/aiCli';
import { AI, aiIds, ProviderKeys } from '@/features/ai/ProviderKeys';
import { TelegramConnect } from '@/features/telegram/TelegramConnect';
import { DiscordConnect } from '@/features/discord/DiscordConnect';
import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { NotificationSettings } from '@/features/inbox/NotificationSettings';
import { LinkedInConnectForm } from '@/features/linkedin/LinkedInConnectForm';
import { useLinkedInController } from '@/features/linkedin/useLinkedInController';
import { MailConnect } from '@/features/mail/MailConnect';
import { MessengerConnect } from '@/features/messenger/MessengerConnect';
import { AccountManager, AccountRow, toolbar } from '@/features/settings/AccountManager';
import { Appearance } from '@/features/settings/Appearance';
import { ResourceMonitor } from '@/features/settings/ResourceMonitor';
import { StorageSettings } from '@/features/settings/StorageSettings';
import { socialNetworks } from '@/features/settings/social-networks';
import { McpMarket } from '@/features/settings/McpMarket';
import { ZaloConnect } from '@/features/zalo/Zalo';
import { useEffect, useRef, useState } from 'react';

const menuNav =
  'flex flex-col gap-0.5 border-r border-(--line) bg-[#fafbfd] px-3 py-4.5 max-[760px]:flex-row max-[760px]:flex-wrap max-[760px]:border-r-0 max-[760px]:border-b dark:bg-(--surface) dark:text-(--ink)';
// Nút trong thanh bên: "!" vì `button { color: inherit; font-size }` toàn cục không nằm trong layer.
const menuItem = 'cursor-pointer rounded-lg border-0 px-2.5 py-2.25 text-left';
const menuItemIdle =
  ' bg-transparent text-[#3d4556]! disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent! dark:text-(--ink)! dark:enabled:hover:bg-(--raised) dark:enabled:hover:text-(--blue)!';
const menuItemActive = ' bg-(--blue-soft) font-semibold text-(--blue)! dark:bg-(--blue-soft) dark:text-(--blue)!';

const page_ =
  'grid h-screen grid-cols-[220px_minmax(0,1fr)] bg-white max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:grid-rows-[auto_minmax(0,1fr)] dark:bg-(--surface) dark:text-(--ink)';
const content =
  'mx-auto w-full max-w-[1200px] min-w-0 overflow-y-auto px-10 pt-8 pb-12 max-[760px]:px-4 max-[760px]:pt-5 max-[760px]:pb-10 dark:bg-(--surface) dark:text-(--ink) [&_h1]:m-0 [&_h1]:mb-1.5 [&_h1]:text-2xl [&_h1]:text-(--ink) [&>section]:mt-9 [&>section>p]:text-[#687386] dark:[&>section>p]:text-(--muted) dark:[&_small]:text-(--muted) dark:[&_:is(section,details,article,label,summary,div:not([data-avatar]))]:border-(--line)';
// "!" vì `button { color: inherit; font-size }` toàn cục không nằm trong layer.
const backBtn =
  'cursor-pointer self-start border-0 bg-transparent px-1.5 py-1 text-[15px]! text-[#5d6575]! dark:text-(--ink)!';
const category = 'mt-7 [&_h2]:m-0 [&_h2]:mb-3 [&_h2]:text-[18px] [&_h2]:text-[#35455e] dark:[&_h2]:text-(--ink)';
const tileGrid = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,254px),1fr))] gap-3 min-[1210px]:grid-cols-3';
const tile =
  'flex min-h-[76px] cursor-pointer items-center gap-3 rounded-[13px] border border-[#dfe6ef] bg-white p-4 text-left text-[17px]! text-[#16243a]! hover:border-[#9fbfff] hover:bg-[#f6f9ff] hover:text-[#175cd3]! focus-visible:border-[#9fbfff] focus-visible:bg-[#f6f9ff] focus-visible:text-[#175cd3]! dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)! dark:hover:bg-(--raised) dark:hover:text-(--blue)! dark:focus-visible:bg-(--raised) dark:focus-visible:text-(--blue)! dark:[&_img[src$=openai.svg]]:invert [&_img]:size-[30px] [&_img]:object-contain [&>span]:grid [&>span]:min-w-0 [&>span]:gap-[5px] [&_b]:ml-auto [&_b]:text-xl [&_b]:font-normal [&_b]:text-[#72829a] [&_small]:text-sm [&_small]:leading-[1.4] [&_small]:text-[#53647c] dark:[&_small]:text-(--ink)';
const addBtn =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-lg border-0 bg-(--blue) px-3.5 py-[9px] text-[16px] font-semibold text-white hover:bg-(--blue-dark) dark:bg-(--blue-dark) dark:hover:bg-(--blue-dark)';
const keyDialog =
  'w-[min(420px,calc(100%-32px))] rounded-[14px] border border-(--line) bg-white p-6 shadow-[0_18px_54px_rgba(20,30,60,.24)] backdrop:bg-[rgba(17,22,18,.42)] dark:bg-(--surface) dark:text-(--ink) [&_h2]:m-0 [&_h2]:mb-[18px] [&_h2]:text-[18px] [&_h2]:text-(--ink)';

const services = {
  ...AI,
  ...socialNetworks,
  facebook: { name: 'Facebook', icon: 'facebook.svg' },
  facebook_groups: { name: 'Facebook Nhóm', icon: 'facebook.svg' },
  shopee: { name: 'Shopee', icon: 'shopee.svg' },
  shopeefood: { name: 'ShopeeFood', icon: 'shopeefood.png' },
  grab: { name: 'Grab', icon: 'grab.png' },
  tiktokshop: { name: 'TikTok Shop', icon: 'tiktokshop.png' },
  lazada: { name: 'Lazada', icon: 'lazada.png' },
  tiki: { name: 'Tiki', icon: 'tiki.png' },
};
type Service = keyof typeof services;
const descriptions: Record<Service, string> = {
  anthropic: 'Soạn kịch bản và chia cảnh',
  openai: 'Viết nội dung và tạo ảnh',
  google: 'Tạo nội dung đa phương tiện',
  gmail: 'Đọc, gửi thư và quản lý chữ ký',
  workspace: 'Gmail, Lịch, Drive, Tài liệu, Chat, Meet, YouTube cho trợ lý',
  outlook: 'Mở hộp thư Outlook trên web',
  zalo: 'Nhắn tin cá nhân và trò chuyện nhóm',
  messenger: 'Facebook cá nhân, Nhóm và Messenger',
  page: 'Quản lý Page: tin nhắn, bình luận, bài đăng',
  instagram: 'Mở tin nhắn Instagram trên web',
  whatsapp: 'Trò chuyện qua WhatsApp Web',
  discord: 'Tin nhắn trực tiếp và nhóm chat Discord',
  telegram: 'Tài khoản Telegram cá nhân và bot',
  facebook: 'Đăng bài trên trang cá nhân',
  facebook_groups: 'Mở và quản lý nhóm Facebook',
  linkedin: 'Đăng bài trên LinkedIn',
  tiktok: 'Mở TikTok, tìm sản phẩm và đăng video thủ công',
  x: 'Soạn bài và đăng thủ công trên X',
  canva: 'Mở Canva để thiết kế',
  figma: 'Mở Figma để thiết kế giao diện',
  shopee: 'Mua sắm trên Shopee',
  shopeefood: 'Đặt đồ ăn qua ShopeeFood',
  grab: 'Đặt đồ ăn qua GrabFood',
  tiktokshop: 'Tìm và so sánh sản phẩm trên TikTok Shop',
  lazada: 'Mua sắm trên Lazada',
  tiki: 'Mua sắm trên Tiki',
};
const sites: Partial<Record<Service, string>> = {
  facebook: appConfig.urls.facebookHome,
  facebook_groups: appConfig.urls.facebookGroups,
  linkedin: appConfig.urls.linkedInFeed,
  outlook: appConfig.urls.outlookMail,
  instagram: appConfig.urls.instagramInbox,
  shopee: appConfig.urls.shopeeHome,
  shopeefood: appConfig.urls.shopeeFoodHome,
  grab: appConfig.urls.grabFoodHome,
  tiktokshop: appConfig.urls.tiktokShopLegacy,
  x: appConfig.urls.xHome,
  canva: appConfig.urls.canvaHome,
  figma: appConfig.urls.figmaHome,
  lazada: appConfig.urls.lazadaHome,
  tiki: appConfig.urls.tikiHome,
};
const social = Object.keys(socialNetworks) as Service[];
const categories: [string, Service[]][] = [
  ['AI Agents', aiIds],
  // Google Workspace là tài khoản của trợ lý, quản lý ở Trợ lý AI.
  ['Mạng xã hội', social.filter((id) => id !== 'workspace')],
];

// Công tắc bật/tắt ứng dụng. Google Workspace chỉ đăng nhập hoặc đăng xuất nên không có.
const switchable = new Set<string>([...social.filter((id) => id !== 'workspace'), ...Object.keys(SHOPS)]);

function LinkedInAccounts() {
  const controller = useLinkedInController();
  const dialog = useRef<HTMLDialogElement>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (adding) dialog.current?.showModal();
  }, [adding]);
  const close = () => setAdding(false);
  return (
    <>
      <div className={toolbar}>
        <strong>Tài khoản LinkedIn</strong>
        <button className={addBtn} onClick={() => setAdding(true)}>
          Thêm tài khoản
        </button>
      </div>
      {controller.accounts.map((account) => (
        <AccountRow
          key={account.id}
          name={account.name || account.id}
          detail={account.connected ? 'Đã kết nối' : 'Cần đăng nhập lại'}
        >
          <AccountChatSettings account={'linkedin:' + account.id} name={account.name || account.id}>
            {!account.connected && (
              <button className={ui.btnSecondary} onClick={() => void controller.removeAccount?.(account.id)}>
                Gỡ
              </button>
            )}
          </AccountChatSettings>
          {account.connected ? (
            <LogoutButton
              logout={async () => {
                await controller.removeAccount?.(account.id);
              }}
            />
          ) : (
            <button className={ui.btnSecondary} onClick={() => setAdding(true)}>
              Đăng nhập lại
            </button>
          )}
        </AccountRow>
      ))}
      {controller.error && <p role="alert">{controller.error}</p>}
      {adding && (
        <dialog ref={dialog} className={keyDialog} onCancel={close}>
          <h2>Kết nối LinkedIn</h2>
          <LinkedInConnectForm onDone={close} onCancel={close} />
        </dialog>
      )}
    </>
  );
}

const serviceSettings: Partial<Record<Service, React.ReactElement>> = {
  gmail: <MailConnect />,
  zalo: <ZaloConnect />,
  discord: <DiscordConnect />,
  telegram: <TelegramConnect />,
  page: <MessengerConnect fanpage />,
  messenger: <MessengerConnect fanpage={false} />,
  linkedin: <LinkedInAccounts />,
  anthropic: <ProviderKeys provider="anthropic" />,
  openai: <ProviderKeys provider="openai" />,
  google: <ProviderKeys provider="google" />,
};

function Manage({ id }: { id: Service }) {
  return serviceSettings[id] ?? <AccountManager service={id} title={services[id].name} />;
}

const menu = [
  [null, 'Kết nối'],
  ['notifications', 'Thông báo'],
  ['appearance', 'Giao diện'],
  ['agent', 'Trợ lý AI'],
  ['mcp', 'Marketplace MCP'],
  ['resources', 'Tài nguyên'],
  ['files', 'Tệp và thư mục'],
  ['system', 'Hệ thống'],
] as const;
type Section = (typeof menu)[number][0];

const sections = {
  notifications: <NotificationSettings />,
  appearance: <Appearance />,
  agent: <AgentProfileSettings />,
  mcp: <McpMarket />,
  files: (
    <>
      <h1 id="account-title">Tệp và thư mục</h1>
      <StorageSettings />
    </>
  ),
  resources: <ResourceMonitor />,
  system: (
    <>
      <h1 id="account-title">Hệ thống</h1>
      <CliConnectionSettings />
    </>
  ),
};

function isService(page: Service | Exclude<Section, null>): page is Service {
  return Object.hasOwn(services, page);
}

export function SettingsPage({
  initialZalo = false,
  onOpenService,
}: {
  initialZalo?: boolean;
  onOpenService: (event: React.MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const [page, setPage] = useState<Service | Section>(initialZalo ? 'zalo' : null);
  const notifications = page === 'notifications';
  const off = useAppsOff();
  // Không có trong thanh bên nghĩa là đang mở một dịch vụ, thuộc mục Kết nối (id null).
  const entry = menu.find(([id]) => id === page);
  const active = entry?.[0] ?? null;
  // Agent chỉ nhận tên mục đang mở; không gửi giá trị cấu hình, tài khoản hay key.
  const sectionName = entry ? entry[1] : services[page as Service].name;
  useAgentContext({
    id: `settings:${page ?? 'index'}`,
    title: `Cài đặt · ${sectionName}`,
    scope: 'settings',
    summary: () => `Người dùng đang xem mục cài đặt: ${sectionName}. (Giá trị cấu hình không được chia sẻ.)`,
    quickPrompts: ['Mục này dùng để làm gì?', 'Hướng dẫn thiết lập'],
  });
  const ai = useAi();
  const anyReady = ai.providers.some((provider) => provider.installed);
  useEffect(() => {
    if (page === null || page in AI) void refreshProviders();
  }, [page]);
  function renderService(page: Service) {
    const disabled = off.includes(page);
    return (
      <div className="w-full">
        <button className={backBtn} type="button" onClick={() => setPage(null)}>
          ← Kết nối
        </button>
        <div className="mt-5.5 mb-7.5 flex items-center gap-3.5">
          <span className="inline-flex size-13 flex-none items-center justify-center rounded-[10px] border border-[#e2e6ec] bg-white text-[20px] font-extrabold text-[#1765dc]">
            <img className="size-7 rounded-md object-contain" src={'/brand-icons/' + services[page].icon} alt="" />
          </span>
          <h1 className="m-0! leading-tight" id="account-title">
            {services[page].name}
          </h1>
          {switchable.has(page) && (
            <button
              type="button"
              role="switch"
              aria-checked={!disabled}
              aria-label={'Bật ' + services[page].name}
              className="ml-auto flex cursor-pointer items-center gap-2 border-0 bg-transparent text-sm font-semibold text-(--ink)"
              onClick={() => setAppOn(page, disabled)}
            >
              {disabled ? 'Đang tắt' : 'Đang bật'}
              <span className={'relative h-6 w-11 rounded-full ' + (disabled ? 'bg-[#cbd5e1]' : 'bg-(--blue)')}>
                <span
                  className={
                    'absolute top-0.5 size-5 rounded-full bg-white transition-all ' +
                    (disabled ? 'left-0.5' : 'left-[22px]')
                  }
                />
              </span>
            </button>
          )}
        </div>
        <Manage id={page} />
        {sites[page] && !(page in SHOPS) && (
          <a
            className="mt-3.5 inline-block text-[14px] text-[#175cd3] no-underline"
            href={sites[page]}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => onOpenService(event, page)}
          >
            Mở trên trình duyệt ↗
          </a>
        )}
      </div>
    );
  }

  function renderConnections() {
    return (
      <>
        <h1 id="account-title">Kết nối</h1>
        <p className="m-0 mb-4 flex items-center gap-2 text-[13px] text-[#4a5160]" role="status">
          <span
            className={'size-[9px] flex-none rounded-full ' + (anyReady ? 'bg-[#25a45b]' : 'bg-[#b9bfcc]')}
            aria-hidden="true"
          />
          {anyReady ? 'AI: đã có key / đã kết nối' : 'AI: chưa có key, hãy kết nối một dịch vụ AI bên dưới'}
        </p>
        {categories.map(([title, ids]) => (
          <section key={title} className={category}>
            <h2>{title}</h2>
            <div className={tileGrid}>
              {ids.map((id) => (
                <button key={id} type="button" className={tile} onClick={() => setPage(id)}>
                  <img className="rounded-md" src={'/brand-icons/' + services[id].icon} alt="" />
                  <span>
                    <strong>{services[id].name}</strong>
                    <small>{off.includes(id) ? 'Đang tắt' : descriptions[id]}</small>
                  </span>
                  <b aria-hidden="true">›</b>
                </button>
              ))}
            </div>
          </section>
        ))}
      </>
    );
  }

  function pageContent() {
    if (page === null) return renderConnections();
    if (isService(page)) return renderService(page);
    return sections[page];
  }

  return (
    <main data-settings-page className={page_}>
      <nav className={menuNav} aria-label="Cài đặt">
        <h2 className="mx-1.5 mt-3 mb-3.5 flex items-center gap-2 text-[18px] text-(--ink)">
          <Icon name="settings" size={18} /> Cài đặt
        </h2>
        {menu.map(([id, name]) => (
          <button
            key={name}
            type="button"
            className={menuItem + (id === active ? menuItemActive : menuItemIdle)}
            {...(id === active && { 'aria-current': 'page' as const })}
            onClick={() => setPage(id)}
          >
            {name}
          </button>
        ))}
      </nav>
      <section
        key={page ?? 'index'}
        className={content}
        aria-labelledby={notifications ? 'notifications-title' : 'account-title'}
      >
        {pageContent()}
      </section>
    </main>
  );
}
