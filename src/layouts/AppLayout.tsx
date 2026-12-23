import { useEffect, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { refreshProviders } from "@/features/ai/aiCli";
import { useAgentContext } from "@/features/agent/agent-context";
import { ContextAgentPanel } from "@/features/agent/ContextAgentPanel";

const navItems: { id: string; label: string; icon: IconName }[] = [
  { id: "ai", label: "AI", icon: "ai" },
  { id: "inbox", label: "Hộp thư", icon: "mail" },
  { id: "contacts", label: "Danh bạ", icon: "contacts" },
  { id: "media", label: "Media", icon: "media" },
  { id: "content", label: "Nội dung", icon: "content" },
  { id: "schedule", label: "Lịch đăng", icon: "calendar" },
  { id: "automation", label: "Tự động hóa", icon: "bolt" },
  { id: "tasks", label: "Tác vụ", icon: "tasks" },
  { id: "system", label: "Máy của tôi", icon: "monitor" },
  { id: "settings", label: "Cài đặt", icon: "settings" },
];

/** Thanh bên dạng rail: chỉ hiện icon, tên mục nằm trong tooltip và nhãn trợ năng. */
export function Sidebar({ onGoAI, onGoVideo, onGoSettings, onGoInbox, onGoContent, onGoSchedule, onGoSystem, current }: { onGoAI: () => void; onGoVideo: () => void; onGoSettings: () => void; onGoInbox: () => void; onGoContent: () => void; onGoSchedule: () => void; onGoSystem: () => void; current: "ai" | "video" | "settings" | "inbox" | "content" | "schedule" | "system" }) {
  useEffect(() => { void refreshProviders(); }, []);

  return (
    <aside className="sidebar" aria-label="Điều hướng chính">
      <button className="brand-lockup" type="button" onClick={onGoInbox} aria-label="Lumina Veyra" title="Lumina Veyra">
        <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 1024 1024" focusable="false"><path d="M512 214 570 438 794 496 570 554 512 778 454 554 230 496 454 438Z" fill="currentColor" /></svg></span>
      </button>
      <nav className="primary-nav">
        {navItems.map((item) => ["ai", "settings", "inbox", "content", "schedule", "system"].includes(item.id) ? (
          <button key={item.id} className={"nav-item" + (current === item.id ? " active" : "")} type="button" onClick={item.id === "ai" ? onGoAI : item.id === "video" ? onGoVideo : item.id === "settings" ? onGoSettings : item.id === "inbox" ? onGoInbox : item.id === "schedule" ? onGoSchedule : item.id === "system" ? onGoSystem : onGoContent} aria-current={current === item.id ? "page" : undefined} aria-label={item.label} title={item.label}>
            <Icon name={item.icon} size={20} />
          </button>
        ) : (
          <button key={item.id} className="nav-item disabled-nav" type="button" disabled aria-label={item.label + " (sắp có)"} title={item.label + " · sắp có"}>
            <Icon name={item.icon} size={20} />
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-footer" title="Ngoại tuyến · Dữ liệu lưu trên thiết bị"><span className="offline-dot" aria-hidden="true" /></div>
      </div>
    </aside>
  );
}

/** Ngữ cảnh chung của trang (mức thấp nhất): chỉ có tiêu đề trang, dùng khi trang không đăng ký ngữ cảnh cụ thể. */
function PageAgentContext({ screen, title }: { screen: string; title: string }) {
  useAgentContext({ id: `page:${screen}`, title, priority: 0, summary: () => `Người dùng đang ở trang: ${title}.` });
  return null;
}

/** Khung chung của mọi màn hình: sidebar bên trái, nội dung bên phải, drawer/hộp thoại ở tầng layout. */
export function AppLayout({ onGoAI, onGoVideo, onGoSettings, onGoInbox, onGoContent, onGoSchedule, onGoSystem, current, drawer, agent, children }: { onGoAI: () => void; onGoVideo: () => void; onGoSettings: () => void; onGoInbox: () => void; onGoContent: () => void; onGoSchedule: () => void; onGoSystem: () => void; current: "ai" | "video" | "settings" | "inbox" | "content" | "schedule" | "system"; drawer?: ReactNode; /** Bật khung Agent theo ngữ cảnh (null ở trang chat Agent và workspace video). */ agent?: { screen: string; title: string } | null; children: ReactNode }) {
  return (
    <div className={"app-shell" + (agent ? " has-agent" : "")}>
      <Sidebar onGoAI={onGoAI} onGoVideo={onGoVideo} onGoSettings={onGoSettings} onGoInbox={onGoInbox} onGoContent={onGoContent} onGoSchedule={onGoSchedule} onGoSystem={onGoSystem} current={current} />
      <div className="app-main">{children}</div>
      {agent ? <><PageAgentContext screen={agent.screen} title={agent.title} /><ContextAgentPanel screen={agent.screen} onOpenConnect={onGoSettings} /></> : null}
      {drawer}
    </div>
  );
}
