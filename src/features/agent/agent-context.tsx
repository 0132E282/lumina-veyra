import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Registry ngữ cảnh cho khung Agent bên phải.
 * Nguồn: các trang/khu vực đang hiển thị tự đăng ký; chỉ lưu trong bộ nhớ của phiên (không ghi đĩa).
 * Không đăng ký key, mật khẩu, token. Nội dung chỉ được gửi tới agent khi người dùng bấm gửi trong khung.
 */
/** `run` có thể trả về một chuỗi để hiển thị cho người dùng (ví dụ lý do không áp dụng được). */
export interface AgentAction {
  label: string;
  run: (text: string) => void | string | Promise<void | string>;
  /** Với các yêu cầu này, agent đưa 3–5 phương án khác nhau; mỗi phương án hiện thành một nút để chọn và chạy action với phương án đó. */
  optionsFor?: string[];
}

/** One step of a guided flow: ask the agent (`prompt`), then do something with its answer (`apply`). A step with no `prompt` only does its `apply`. */
/** A reply that is data for the screen (a list of videos): shown as `display` instead of the raw text, and saved straight away by `save`. */
export interface AgentDataReply { display: string; save: () => Promise<void | string> }

/** An `apply` may return this to ask for the same step once more (the flow asks again with a reminder, then gives up). */
export const RETRY_STEP = "\u0000retry";

export interface AgentStep {
  label: string;
  /** Gợi ý ngắn hiện ở khung "Tiếp tục bước…?" trước khi bước này chạy. */
  hint?: string;
  prompt?: (outputs: string[], idea: string) => string;
  /** Returning a text stops the flow and shows it; throwing does the same. */
  apply: (answer: string, outputs: string[]) => Promise<void | string>;
}
/** A chain of steps the user starts with one button, from an idea typed in the box (or `fallbackIdea`). */
export interface AgentPipeline {
  label: string;
  steps: AgentStep[];
  fallbackIdea?: () => string;
  /** With no idea typed: the first step still to do and what the earlier steps already produced, so the flow continues where the project stopped. */
  resume?: () => { index: number; outputs: string[] };
}

export interface AgentContextInput {
  /** Khóa duy nhất, gồm kênh/tài khoản/hội thoại: cuộc trò chuyện với agent tách theo khóa này. */
  id: string;
  title: string;
  /** Được gọi lúc gửi để lấy phần ngữ cảnh đang hiển thị. */
  summary: () => string;
  /** Chỉ chạy khi người dùng bấm nút trên câu trả lời của agent. */
  actions?: AgentAction[];
  quickPrompts?: string[];
  /** Chuỗi bước chạy liền một mạch khi người dùng bấm nút quy trình. */
  pipeline?: AgentPipeline;
  /** Nhận ra câu trả lời là dữ liệu của màn hình để hiển thị gọn và lưu ngay. */
  dataReply?: (text: string) => AgentDataReply | null;
  /** Chỉ dùng khi màn hình hiện tại trùng (các màn luôn được giữ mount như hộp thư). */
  scope?: string;
  /** Cao hơn thì được ưu tiên; mặc định 1, ngữ cảnh chung của trang là 0. */
  priority?: number;
}

export const MAX_CONTEXT_CHARS = 6000;

// A place inside the Agent panel where a screen can show its own controls (the video setup). The panel sets it while it is open.
let slot: HTMLElement | null = null;
const slotListeners = new Set<() => void>();
export function setAgentSlot(element: HTMLElement | null) { if (slot === element) return; slot = element; slotListeners.forEach((listener) => listener()); }
// Bước của quy trình đang chạy (hoặc sắp chạy, khi chờ người dùng đồng ý); màn hình dùng nó để hiện đúng phần điều khiển của bước đó.
let stage: string | null = null;
const stageListeners = new Set<() => void>();
export function setAgentStage(label: string | null) { if (stage === label) return; stage = label; stageListeners.forEach((listener) => listener()); }
export function useAgentStage() { return useSyncExternalStore((listener) => { stageListeners.add(listener); return () => { stageListeners.delete(listener); }; }, () => stage); }
export function useAgentSlot() { return useSyncExternalStore((listener) => { slotListeners.add(listener); return () => { slotListeners.delete(listener); }; }, () => slot); }

interface Entry { token: number; meta: Omit<AgentContextInput, "summary" | "actions" | "pipeline" | "dataReply">; get: () => AgentContextInput }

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

export interface ActiveAgentContext { id: string; title: string; quickPrompts: string[]; summary: () => string; actions: () => AgentAction[]; pipeline: () => AgentPipeline | undefined; dataReply: (text: string) => AgentDataReply | null }

function pick(scope: string | null): Entry | undefined {
  const usable = entries.filter((entry) => !entry.meta.scope || entry.meta.scope === scope);
  return usable.reduce<Entry | undefined>((best, entry) => !best || (entry.meta.priority ?? 1) > (best.meta.priority ?? 1) || ((entry.meta.priority ?? 1) === (best.meta.priority ?? 1) && entry.token > best.token) ? entry : best, undefined);
}

/** Ngữ cảnh đang áp dụng cho màn hình `scope`, cho code ngoài React (đọc một lần, không theo dõi thay đổi). */
export function currentAgentContext(scope: string | null): { title: string; summary: () => string } | null {
  const entry = pick(scope);
  return entry ? { title: entry.meta.title, summary: () => entry.get().summary() } : null;
}

/** Ngữ cảnh đang áp dụng cho màn hình `scope`; đổi khi có ngữ cảnh đăng ký/gỡ. */
export function useActiveAgentContext(scope: string | null): ActiveAgentContext | null {
  const current = useSyncExternalStore(subscribe, () => version);
  void current;
  const entry = pick(scope);
  if (!entry) return null;
  return { id: entry.meta.id, title: entry.meta.title, quickPrompts: entry.meta.quickPrompts ?? [], summary: () => entry.get().summary(), actions: () => entry.get().actions ?? [], pipeline: () => entry.get().pipeline, dataReply: (text) => entry.get().dataReply?.(text) ?? null };
}

/** Che các chuỗi giống khóa/token và cắt độ dài trước khi gửi. */
export function sanitizeContext(text: string): string {
  const redacted = text
    .replace(/\b(sk|pk|xox[a-z]?|ghp|AIza)[-_A-Za-z0-9]{16,}/g, "[đã ẩn]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [đã ẩn]")
    .replace(/((?:password|mật khẩu|token|api[_ -]?key|secret)\s*[:=]\s*)\S+/gi, "$1[đã ẩn]");
  return redacted.length > MAX_CONTEXT_CHARS ? redacted.slice(0, MAX_CONTEXT_CHARS) + "\n…(đã cắt bớt)" : redacted;
}

const ASK_EVENT = "lumina:ask-agent";
/** Gõ "@veyra …" trong ô soạn tin: mở khung Agent và hỏi AI (không gửi gì cho người chat). Phần chữ sau @veyra là yêu cầu, trống thì xin gợi ý trả lời. */
export const VEYRA_MENTION = /^\s*@(?:veyra|veray)\b[:,]?\s*/i;
/** Danh sách gợi ý hiện khi gõ "@v", "@ve"… đến "@veyra": chọn một mục để hỏi AI ngay. */
export const VEYRA_REPLY_PROMPTS = ["Gợi ý câu trả lời"];
/** Mục để người dùng tự gõ yêu cầu: chèn "@veyra " vào ô soạn tin, gõ yêu cầu rồi Enter. */
export const VEYRA_CUSTOM = "Trả lời theo yêu cầu của tôi";
/** Mục nhờ AI đặt lịch nhắc hẹn: chèn "@veyra đặt lịch " vào ô soạn tin, gõ thời gian và việc rồi Enter. */
export const VEYRA_SCHEDULE = "Đặt lịch bằng AI";
export const VEYRA_SUGGESTIONS = [...VEYRA_REPLY_PROMPTS, VEYRA_CUSTOM, VEYRA_SCHEDULE, "Tóm tắt hội thoại"];
const VEYRA_NAMES = ["veyra", "veray"];
/** True khi toàn bộ nội dung ô soạn tin chỉ là "@" + phần đầu của tên (ít nhất một chữ), tức người dùng đang gõ tên AI. */
export function typingVeyraName(draft: string): boolean {
  const match = /^\s*@([a-z]{1,5})$/i.exec(draft);
  return !!match && VEYRA_NAMES.some((name) => name.startsWith(match[1]!.toLowerCase()));
}
export function askAgent(text: string) { window.dispatchEvent(new CustomEvent<string>(ASK_EVENT, { detail: text })); }
const VEYRA_SCHEDULE_WORDS = /^(?:đặt lịch|dat lich|nhắc hẹn|nhac hen|đặt hẹn|dat hen)\b[:,]?\s*/i;
/** "@veyra đặt lịch …" → phần yêu cầu đặt lịch sau cụm đó (chuỗi rỗng nếu chưa gõ gì), null nếu không phải. */
export function veyraScheduleRequest(draft: string): string | null {
  const match = VEYRA_MENTION.exec(draft);
  if (!match) return null;
  const rest = draft.slice(match[0].length);
  const words = VEYRA_SCHEDULE_WORDS.exec(rest);
  return words ? rest.slice(words[0].length).trim() : null;
}
/** "@veyra …" ở đầu ô soạn tin → yêu cầu soạn trả lời (null nếu không phải). */
export function veyraMentionRequest(draft: string): string | null {
  const match = VEYRA_MENTION.exec(draft);
  if (!match) return null;
  if (veyraScheduleRequest(draft) !== null) return null;
  const rest = draft.slice(match[0].length).trim();
  return rest ? `Gợi ý câu trả lời: ${rest}` : "Gợi ý câu trả lời";
}
export function onAskAgent(listener: (text: string) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<string>).detail);
  window.addEventListener(ASK_EVENT, handler);
  return () => window.removeEventListener(ASK_EVENT, handler);
}
