import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Registry ngữ cảnh cho khung Agent bên phải.
 * Nguồn: các trang/khu vực đang hiển thị tự đăng ký; chỉ lưu trong bộ nhớ của phiên (không ghi đĩa).
 * Không đăng ký key, mật khẩu, token. Nội dung chỉ được gửi tới agent khi người dùng bấm gửi trong khung.
 */
export interface AgentAction { label: string; run: (text: string) => void }

export interface AgentContextInput {
  /** Khóa duy nhất, gồm kênh/tài khoản/hội thoại: cuộc trò chuyện với agent tách theo khóa này. */
  id: string;
  title: string;
  /** Được gọi lúc gửi để lấy phần ngữ cảnh đang hiển thị. */
  summary: () => string;
  /** Chỉ chạy khi người dùng bấm nút trên câu trả lời của agent. */
  actions?: AgentAction[];
  quickPrompts?: string[];
  /** Chỉ dùng khi màn hình hiện tại trùng (các màn luôn được giữ mount như hộp thư). */
  scope?: string;
  /** Cao hơn thì được ưu tiên; mặc định 1, ngữ cảnh chung của trang là 0. */
  priority?: number;
}

export const MAX_CONTEXT_CHARS = 6000;

interface Entry { token: number; meta: Omit<AgentContextInput, "summary" | "actions">; get: () => AgentContextInput }

let entries: Entry[] = [];
let version = 0;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useAgentContext(input: AgentContextInput) {
  const latest = useRef(input);
  latest.current = input;
  const prompts = (input.quickPrompts ?? []).join("\u0001");
  useEffect(() => {
    const token = ++seq;
    const entry: Entry = { token, meta: { id: input.id, title: input.title, scope: input.scope, priority: input.priority, quickPrompts: prompts ? prompts.split("\u0001") : [] }, get: () => latest.current };
    entries = [...entries, entry];
    emit();
    return () => { entries = entries.filter((item) => item.token !== token); emit(); };
  }, [input.id, input.title, input.scope, input.priority, prompts]);
}

export interface ActiveAgentContext { id: string; title: string; quickPrompts: string[]; summary: () => string; actions: () => AgentAction[] }

function pick(scope: string | null): Entry | undefined {
  const usable = entries.filter((entry) => !entry.meta.scope || entry.meta.scope === scope);
  return usable.reduce<Entry | undefined>((best, entry) => !best || (entry.meta.priority ?? 1) > (best.meta.priority ?? 1) || ((entry.meta.priority ?? 1) === (best.meta.priority ?? 1) && entry.token > best.token) ? entry : best, undefined);
}

/** Ngữ cảnh đang áp dụng cho màn hình `scope`; đổi khi có ngữ cảnh đăng ký/gỡ. */
export function useActiveAgentContext(scope: string | null): ActiveAgentContext | null {
  const current = useSyncExternalStore(subscribe, () => version);
  void current;
  const entry = pick(scope);
  if (!entry) return null;
  return { id: entry.meta.id, title: entry.meta.title, quickPrompts: entry.meta.quickPrompts ?? [], summary: () => entry.get().summary(), actions: () => entry.get().actions ?? [] };
}

/** Che các chuỗi giống khóa/token và cắt độ dài trước khi gửi. */
export function sanitizeContext(text: string): string {
  const redacted = text
    .replace(/\b(sk|pk|xox[a-z]?|ghp|AIza)[-_A-Za-z0-9]{16,}/g, "[đã ẩn]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [đã ẩn]")
    .replace(/((?:password|mật khẩu|token|api[_ -]?key|secret)\s*[:=]\s*)\S+/gi, "$1[đã ẩn]");
  return redacted.length > MAX_CONTEXT_CHARS ? redacted.slice(0, MAX_CONTEXT_CHARS) + "\n…(đã cắt bớt)" : redacted;
}
