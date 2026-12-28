import { isTauri } from '@tauri-apps/api/core';
import { requestLuminaCli } from '@/features/ai/luminaCli';
import { useCallback, useEffect, useState } from 'react';

/**
 * Ứng dụng cho Agent (MCP server). Nguồn: người dùng tự thêm trong Cài đặt → Kết nối.
 * Nơi lưu: Rust `mcp.rs` (tệp cấu hình + kho khóa cho giá trị bí mật). Giao diện không đọc được giá trị bí mật.
 */
export type AgentAppKind = 'http' | 'sse' | 'stdio';

export interface AgentApp {
  id: string;
  name: string;
  kind: AgentAppKind;
  url: string | null;
  command: string | null;
  args: string[];
  /** Tên header (http/sse) hoặc biến môi trường (stdio); giá trị nằm trong kho khóa. */
  secretNames: string[];
  enabled: boolean;
  confirmed: boolean;
  lastCheck: { ok: boolean; message: string; at: number } | null;
}

export interface AgentAppInput {
  id?: string;
  name: string;
  kind: AgentAppKind;
  url?: string;
  command?: string;
  args?: string[];
  secrets: { name: string; value: string }[];
  confirmed: boolean;
}

/**
 * Mẫu có sẵn. Chỉ gồm máy chủ chính thức đã kiểm tra dùng được với token tĩnh (không OAuth).
 * Người dùng tự nhập token; mẫu chỉ điền sẵn địa chỉ/lệnh và tên header/biến.
 */
export interface AgentAppTemplate {
  id: string;
  name: string;
  description: string;
  kind: AgentAppKind;
  url?: string;
  command?: string;
  args?: string[];
  secretName: string;
  secretPlaceholder: string;
  guideUrl: string;
  /** Nhóm hiển thị trong danh mục. */
  group: AgentAppGroup;
  /** Màu nền icon (chữ cái dự phòng hoặc nền logo). */
  color: string;
  /** Khóa tới logo trong `src/features/settings/app-logos`; thiếu thì dùng chữ cái. */
  logo?: string;
}

export type AgentAppGroup = 'popular' | 'new' | 'projects' | 'customers';
export const AGENT_APP_GROUPS: { id: AgentAppGroup; label: string }[] = [
  { id: 'popular', label: 'Phổ biến' },
  { id: 'new', label: 'Mới & đáng chú ý' },
  { id: 'projects', label: 'Dự án & tự động hóa' },
  { id: 'customers', label: 'Chăm sóc khách hàng' },
];

/** Máy chủ chính thức chỉ đăng nhập bằng OAuth (đã kiểm tra trả 401 + resource_metadata với token tĩnh). Chưa thể thêm. */
export interface OAuthOnlyApp {
  id: string;
  name: string;
  description: string;
  group: AgentAppGroup;
  color: string;
  logo?: string;
}
export const OAUTH_ONLY_APPS: OAuthOnlyApp[] = [
  {
    id: 'canva',
    name: 'Canva',
    description: 'Thiết kế và chỉnh sửa bản thiết kế Canva.',
    group: 'popular',
    color: '#7d2ae8',
    logo: 'canva',
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Tìm tin nhắn và gửi tin trong không gian Slack.',
    group: 'popular',
    color: '#611f69',
    logo: 'slack',
  },
  {
    id: 'figma',
    name: 'Figma',
    description: 'Đọc thiết kế và ngữ cảnh mã từ tệp Figma.',
    group: 'new',
    color: '#0acf83',
    logo: 'figma',
  },
  {
    id: 'monday',
    name: 'monday.com',
    description: 'Quản lý bảng, mục công việc và tiến độ.',
    group: 'projects',
    color: '#ff3d57',
    logo: 'monday',
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    description: 'Tra cứu liên hệ, thương vụ và hoạt động CRM.',
    group: 'customers',
    color: '#ff7a59',
    logo: 'hubspot',
  },
];

export const AGENT_APP_TEMPLATES: AgentAppTemplate[] = [
  {
    id: 'github',
    name: 'GitHub',
    description: 'Đọc và quản lý kho mã, issue, pull request qua máy chủ MCP của GitHub.',
    kind: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    secretName: 'Authorization',
    secretPlaceholder: 'Bearer <Personal Access Token>',
    guideUrl: 'https://github.com/settings/personal-access-tokens/new',
    group: 'popular',
    color: '#24292f',
    logo: 'github',
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'Tra cứu và cập nhật issue, dự án, chu kỳ công việc trong Linear.',
    kind: 'http',
    url: 'https://mcp.linear.app/mcp',
    secretName: 'Authorization',
    secretPlaceholder: 'Bearer <Linear API key>',
    guideUrl: 'https://linear.app/docs/mcp',
    group: 'projects',
    color: '#5e6ad2',
    logo: 'linear',
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Đọc và ghi trang, cơ sở dữ liệu Notion. Chạy trên máy, cần Node.js.',
    kind: 'stdio',
    command: 'npx',
    args: ['-y', '@notionhq/notion-mcp-server'],
    secretName: 'NOTION_TOKEN',
    secretPlaceholder: 'ntn_…',
    guideUrl: 'https://www.notion.so/profile/integrations',
    group: 'popular',
    color: '#37352f',
    logo: 'notion',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    description: 'Xem lỗi, sự cố và hiệu năng trong Sentry. Token dạng Sentry-Bearer.',
    kind: 'http',
    url: 'https://mcp.sentry.dev/mcp',
    secretName: 'Authorization',
    secretPlaceholder: 'Sentry-Bearer <Sentry auth token>',
    guideUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
    group: 'new',
    color: '#362d59',
    logo: 'sentry',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    description: 'Tra cứu khách hàng, thanh toán, hóa đơn bằng khóa API Agent của Stripe.',
    kind: 'http',
    url: 'https://mcp.stripe.com',
    secretName: 'Authorization',
    secretPlaceholder: 'Bearer <Stripe agent API key>',
    guideUrl: 'https://docs.stripe.com/mcp',
    group: 'customers',
    color: '#635bff',
    logo: 'stripe',
  },
];

const CHANGED = 'lumina-agent-apps-changed';
const text = <Thrown>(reason: Thrown, fallback: string) => (typeof reason === 'string' ? reason : fallback);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLastCheck(value: unknown): AgentApp['lastCheck'] {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.ok !== 'boolean' || typeof value.message !== 'string' || typeof value.at !== 'number') {
    throw new Error('Lumina CLI trả kết quả MCP không hợp lệ.');
  }
  return { ok: value.ok, message: value.message, at: value.at };
}

function parseAgentApp(value: unknown): AgentApp {
  if (!isRecord(value)) throw new Error('Lumina CLI trả ứng dụng MCP không hợp lệ.');
  const kind = value.kind;
  const args = value.args;
  const secretNames = value.secretNames;
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    (kind !== 'http' && kind !== 'sse' && kind !== 'stdio') ||
    (value.url !== null && typeof value.url !== 'string') ||
    (value.command !== null && typeof value.command !== 'string') ||
    !Array.isArray(args) ||
    !args.every((arg): arg is string => typeof arg === 'string') ||
    !Array.isArray(secretNames) ||
    !secretNames.every((name): name is string => typeof name === 'string') ||
    typeof value.enabled !== 'boolean' ||
    typeof value.confirmed !== 'boolean'
  ) {
    throw new Error('Lumina CLI trả ứng dụng MCP không hợp lệ.');
  }
  return {
    id: value.id,
    name: value.name,
    kind,
    url: value.url,
    command: value.command,
    args,
    secretNames,
    enabled: value.enabled,
    confirmed: value.confirmed,
    lastCheck: parseLastCheck(value.lastCheck),
  };
}

function parseAgentApps(value: unknown): AgentApp[] {
  if (!Array.isArray(value)) throw new Error('Lumina CLI trả danh sách MCP không hợp lệ.');
  return value.map(parseAgentApp);
}

function parseCheck(value: unknown): { ok: boolean; message: string; at: number } {
  const check = parseLastCheck(value);
  if (!check) throw new Error('Lumina CLI trả kết quả MCP không hợp lệ.');
  return check;
}

export const agentApps = {
  list: async () => parseAgentApps(await requestLuminaCli('mcp_list', {})),
  async save(input: AgentAppInput) {
    const result = await requestLuminaCli('mcp_save', { input }).then(parseAgentApp).catch((event: unknown) => {
      throw text(event, 'Không lưu được ứng dụng.');
    });
    notify();
    return result;
  },
  async remove(id: string) {
    await requestLuminaCli('mcp_delete', { id }).catch((event: unknown) => {
      throw text(event, 'Không xóa được ứng dụng.');
    });
    notify();
  },
  async setEnabled(id: string, enabled: boolean) {
    const result = await requestLuminaCli('mcp_set_enabled', { id, enabled }).then(parseAgentApp).catch((event: unknown) => {
      throw text(event, 'Không đổi được trạng thái.');
    });
    notify();
    return result;
  },
  async test(id: string) {
    const result = await requestLuminaCli('mcp_test', { id }).then(parseCheck).catch((event: unknown) => {
      throw text(event, 'Không kiểm tra được kết nối.');
    });
    notify();
    return result;
  },
};

function notify() {
  window.dispatchEvent(new Event(CHANGED));
}

/** Danh sách ứng dụng; tự tải lại khi có thay đổi ở nơi khác trong app. */
export function useAgentApps(): { apps: AgentApp[]; error: string; loaded: boolean } {
  const [state, setState] = useState<{ apps: AgentApp[]; error: string; loaded: boolean }>({
    apps: [],
    error: '',
    loaded: !isTauri(),
  });
  const load = useCallback(async () => {
    if (!isTauri()) return;
    try {
      setState({ apps: await agentApps.list(), error: '', loaded: true });
    } catch (error) {
      setState({ apps: [], error: text(error, 'Không đọc được danh sách ứng dụng.'), loaded: true });
    }
  }, []);
  useEffect(() => {
    void load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  return state;
}

/** Hiển thị lệnh đầy đủ để người dùng xác nhận (các đối số có khoảng trắng được đặt trong dấu nháy). */
export function commandLine(command: string, args: string[]): string {
  return [command, ...args].map((part) => (/[\s"'\\]/.test(part) ? JSON.stringify(part) : part)).join(' ');
}

export function hasControlChars(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || (code >= 127 && code < 160);
  });
}

/** Tách ô đối số: mỗi dòng một đối số, giữ nguyên khoảng trắng bên trong. */
export function parseArgs(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
