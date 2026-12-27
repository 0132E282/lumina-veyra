import { Icon, type IconName } from '@/components/Icon';
import { useAgentContext } from '@/features/agent/agent-context';
import { ContextAgentPanel } from '@/features/agent/ContextAgentPanel';
import { refreshProviders } from '@/features/ai/aiCli';
import { useEffect, type ReactNode } from 'react';

const navItem =
  'flex size-11 cursor-pointer items-center justify-center rounded-[11px] border border-transparent bg-transparent p-0 text-sm font-medium hover:enabled:bg-[#e9ecf2] hover:enabled:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)';

const navItems: { id: string; label: string; icon: IconName }[] = [
  { id: 'ai', label: 'AI', icon: 'ai' },
  { id: 'inbox', label: 'Hộp thư', icon: 'mail' },
  { id: 'contacts', label: 'Nhóm Facebook', icon: 'contacts' },
  { id: 'video', label: 'Video', icon: 'video' },
  { id: 'media', label: 'Media', icon: 'media' },
  { id: 'content', label: 'Nội dung', icon: 'content' },
  { id: 'schedule', label: 'Lịch đăng', icon: 'calendar' },
  { id: 'automation', label: 'Tự động hóa', icon: 'bolt' },
  { id: 'tasks', label: 'Tác vụ', icon: 'tasks' },
  { id: 'system', label: 'Máy của tôi', icon: 'monitor' },
  { id: 'settings', label: 'Cài đặt', icon: 'settings' },
];

/** Thanh bên dạng rail: chỉ hiện icon, tên mục nằm trong tooltip và nhãn trợ năng. */
export function Sidebar({
  onGoAI,
  onGoVideo,
  onGoSettings,
  onGoInbox,
  onGoContent,
  onGoSchedule,
  onGoSystem,
  onGoContacts,
  current,
}: {
  onGoAI: () => void;
  onGoVideo: () => void;
  onGoSettings: () => void;
  onGoInbox: () => void;
  onGoContent: () => void;
  onGoSchedule: () => void;
  onGoSystem: () => void;
  onGoContacts: () => void;
  current: 'ai' | 'video' | 'settings' | 'inbox' | 'content' | 'schedule' | 'system' | 'contacts';
}) {
  useEffect(() => {
    void refreshProviders();
  }, []);

  return (
    <aside
      className="sticky top-0 flex h-screen flex-col items-center border-r border-(--line) bg-[#f3f4f7] px-2 pt-0 pb-3 dark:bg-(--surface) dark:text-(--ink)"
      aria-label="Điều hướng chính"
    >
      <button
        className="-mx-2 mb-0 flex h-[60px] w-[calc(100%+16px)] cursor-pointer items-center justify-center gap-[11px] border-0 border-b border-(--line) bg-transparent p-0 text-left"
        type="button"
        onClick={onGoInbox}
        aria-label="Lumina Veyra"
        title="Lumina Veyra"
      >
        <span
          className="grid size-9 place-items-center rounded-[10px] bg-(--blue) p-0 text-[15px] leading-[0] text-white [&_svg]:block [&_svg]:size-[62%]"
          aria-hidden="true"
        >
          <svg viewBox="0 0 1024 1024" focusable="false">
            <path d="M512 214 570 438 794 496 570 554 512 778 454 554 230 496 454 438Z" fill="currentColor" />
          </svg>
        </span>
      </button>
      <nav className="grid w-full justify-items-center gap-1.5 pt-3">
        {navItems.map((item) =>
          ['ai', 'video', 'settings', 'inbox', 'content', 'schedule', 'system', 'contacts'].includes(item.id) ? (
            <button
              key={item.id}
              className={
                navItem +
                (current === item.id
                  ? ' border-(--blue-line) bg-(--blue-soft) text-(--blue) dark:bg-(--blue-soft) dark:text-(--blue)'
                  : ' text-[#2a3140] dark:text-(--muted)')
              }
              type="button"
              onClick={
                item.id === 'ai'
                  ? onGoAI
                  : item.id === 'video'
                    ? onGoVideo
                    : item.id === 'settings'
                      ? onGoSettings
                      : item.id === 'inbox'
                        ? onGoInbox
                        : item.id === 'schedule'
                          ? onGoSchedule
                          : item.id === 'system'
                            ? onGoSystem
                            : item.id === 'contacts'
                              ? onGoContacts
                              : onGoContent
              }
              aria-current={current === item.id ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
            >
              <Icon name={item.icon} size={24} />
            </button>
          ) : (
            <button
              key={item.id}
              className={navItem + ' text-[#2a3140] opacity-[.72] dark:text-(--muted)'}
              type="button"
              disabled
              aria-label={item.label + ' (sắp có)'}
              title={item.label + ' · sắp có'}
            >
              <Icon name={item.icon} size={24} />
            </button>
          ),
        )}
      </nav>
      <div className="mt-auto grid w-full justify-items-center gap-2.5 border-t border-(--line) pt-3">
        <div
          className="flex items-center justify-center gap-2 pt-1 text-[11px] leading-[1.35] text-[#4a5160]"
          title="Ngoại tuyến · Dữ liệu lưu trên thiết bị"
        >
          <span className="size-[9px] flex-none rounded-full bg-[#9aa0ab]" aria-hidden="true" />
        </div>
      </div>
    </aside>
  );
}

/** Ngữ cảnh chung của trang (mức thấp nhất): chỉ có tiêu đề trang, dùng khi trang không đăng ký ngữ cảnh cụ thể. */
function PageAgentContext({ screen, title }: { screen: string; title: string }) {
  useAgentContext({ id: `page:${screen}`, title, priority: 0, summary: () => `Người dùng đang ở trang: ${title}.` });
  return null;
}

/** Khung chung của mọi màn hình: sidebar bên trái, nội dung bên phải, khung Agent ở tầng layout. */
export function AppLayout({
  onGoAI,
  onGoVideo,
  onGoSettings,
  onGoInbox,
  onGoContent,
  onGoSchedule,
  onGoSystem,
  onGoContacts,
  current,
  agent,
  children,
}: {
  onGoAI: () => void;
  onGoVideo: () => void;
  onGoSettings: () => void;
  onGoInbox: () => void;
  onGoContent: () => void;
  onGoSchedule: () => void;
  onGoSystem: () => void;
  onGoContacts: () => void;
  current: 'ai' | 'video' | 'settings' | 'inbox' | 'content' | 'schedule' | 'system' | 'contacts';
  /** Bật khung Agent theo ngữ cảnh (null ở trang chat Agent). */ agent?: { screen: string; title: string } | null;
  children: ReactNode;
}) {
  return (
    <div
      className={
        'grid min-h-screen overflow-x-clip dark:bg-(--base) dark:text-(--ink) ' +
        (agent ? 'grid-cols-[64px_minmax(0,1fr)_auto]' : 'grid-cols-[64px_minmax(0,1fr)]')
      }
    >
      <Sidebar
        onGoAI={onGoAI}
        onGoVideo={onGoVideo}
        onGoSettings={onGoSettings}
        onGoInbox={onGoInbox}
        onGoContent={onGoContent}
        onGoSchedule={onGoSchedule}
        onGoSystem={onGoSystem}
        onGoContacts={onGoContacts}
        current={current}
      />
      <div className="min-w-0">{children}</div>
      {agent ? (
        <>
          <PageAgentContext screen={agent.screen} title={agent.title} />
          <ContextAgentPanel screen={agent.screen} onOpenConnect={onGoSettings} />
        </>
      ) : null}
    </div>
  );
}
