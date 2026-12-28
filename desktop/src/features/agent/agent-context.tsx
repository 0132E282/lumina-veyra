import type { PromptSpec } from '@/prompts/browser';
import { createStore } from '@/store/createStore';
import { useEffect, useRef } from 'react';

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
export interface AgentDataReply {
  display: string;
  save: () => Promise<void | string>;
}

/** An `apply` may return this to ask for the same step once more (the flow asks again with a reminder, then gives up). */
export const RETRY_STEP = '\u0000retry';

export interface AgentStep {
  label: string;
  /** Gợi ý ngắn hiện ở khung "Tiếp tục bước…?" trước khi bước này chạy. */
  hint?: string;
  prompt?: (outputs: string[], idea: string) => PromptSpec;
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
  /** Dặn dò riêng của màn hình, dựng lúc gửi rồi nối vào cuối ngữ cảnh. */
  guide?: () => PromptSpec;
  /** Chỉ chạy khi người dùng bấm nút trên câu trả lời của agent. */
  actions?: AgentAction[];
  quickPrompts?: string[];
  /** Nội dung bản nháp dùng để gợi ý ý tưởng, chỉ đọc khi người dùng yêu cầu. */
  ideaSource?: () => string;
  /** Capture the draft revision before a writing request; returns false if it changed. */
  prepareWrittenReply?: () => (text: string) => boolean;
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
const slotStore = createStore<HTMLElement | null>('agentSlot', null);
export function setAgentSlot(element: HTMLElement | null) {
  if (slotStore.get() === element) return;
  slotStore.set(element);
}
// Bước của quy trình đang chạy (hoặc sắp chạy, khi chờ người dùng đồng ý); màn hình dùng nó để hiện đúng phần điều khiển của bước đó.
const stageStore = createStore<string | null>('agentStage', null);
export function setAgentStage(label: string | null) {
  if (stageStore.get() === label) return;
  stageStore.set(label);
}
export const useAgentStage = () => stageStore.use();
export const useAgentSlot = () => slotStore.use();


interface Entry {
  token: number;
  meta: Omit<AgentContextInput, 'summary' | 'guide' | 'actions' | 'pipeline' | 'dataReply' | 'ideaSource' | 'prepareWrittenReply'>;
  get: () => AgentContextInput;
}

const entryStore = createStore<Entry[]>('agentEntries', []);
let seq = 0;

export function useAgentContext(input: AgentContextInput) {
  const latest = useRef(input);
  latest.current = input;
  const prompts = (input.quickPrompts ?? []).join('\u0001');
  useEffect(() => {
    const token = ++seq;
    const entry: Entry = {
      token,
      meta: {
        id: input.id,
        title: input.title,
        scope: input.scope,
        priority: input.priority,
        quickPrompts: prompts ? prompts.split('\u0001') : [],
      },
      get: () => latest.current,
    };
    entryStore.set([...entryStore.get(), entry]);
    return () => {
      entryStore.set(entryStore.get().filter((item) => item.token !== token));
    };
  }, [input.id, input.title, input.scope, input.priority, prompts]);
}

export interface ActiveAgentContext {
  id: string;
  title: string;
  quickPrompts: string[];
  summary: () => string;
  ideaSource: () => string;
  prepareWrittenReply: () => ((text: string) => boolean) | undefined;
  actions: () => AgentAction[];
  guide: () => PromptSpec | undefined;
  pipeline: () => AgentPipeline | undefined;
  dataReply: (text: string) => AgentDataReply | null;
}

function pick(scope: string | null, entries: Entry[] = entryStore.get()): Entry | undefined {
  const usable = entries.filter((entry) => !entry.meta.scope || entry.meta.scope === scope);
  return usable.reduce<Entry | undefined>(
    (best, entry) =>
      !best ||
      (entry.meta.priority ?? 1) > (best.meta.priority ?? 1) ||
      ((entry.meta.priority ?? 1) === (best.meta.priority ?? 1) && entry.token > best.token)
        ? entry
        : best,
    undefined,
  );
}

/** Ngữ cảnh đang áp dụng cho màn hình `scope`, cho code ngoài React (đọc một lần, không theo dõi thay đổi). */
export function currentAgentContext(scope: string | null): { title: string; summary: () => string } | null {
  const entry = pick(scope);
  return entry ? { title: entry.meta.title, summary: () => entry.get().summary() } : null;
}

/** Ngữ cảnh đang áp dụng cho màn hình `scope`; đổi khi có ngữ cảnh đăng ký/gỡ. */
export function useActiveAgentContext(scope: string | null): ActiveAgentContext | null {
  const entry = pick(scope, entryStore.use());
  if (!entry) return null;
  return {
    id: entry.meta.id,
    title: entry.meta.title,
    quickPrompts: entry.meta.quickPrompts ?? [],
    summary: () => entry.get().summary(),
    ideaSource: () => entry.get().ideaSource?.() ?? '',
    prepareWrittenReply: () => entry.get().prepareWrittenReply?.(),
    actions: () => entry.get().actions ?? [],
    guide: () => entry.get().guide?.(),
    pipeline: () => entry.get().pipeline,
    dataReply: (text) => entry.get().dataReply?.(text) ?? null,
  };
}

/** Che các chuỗi giống khóa/token và cắt độ dài trước khi gửi. */
export function sanitizeContext(text: string): string {
  const redacted = text
    .replace(/\b(sk|pk|xox[a-z]?|ghp|AIza)[-_A-Za-z0-9]{16,}/g, '[đã ẩn]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [đã ẩn]')
    .replace(/((?:password|mật khẩu|token|api[_ -]?key|secret)\s*[:=]\s*)\S+/gi, '$1[đã ẩn]');
  return redacted.length > MAX_CONTEXT_CHARS ? redacted.slice(0, MAX_CONTEXT_CHARS) + '\n…(đã cắt bớt)' : redacted;
}

const ASK_EVENT = 'lumina:ask-agent';
const OPEN_EVENT = 'lumina:open-agent';
/** Mở sidebar mà không gửi nội dung tới nhà cung cấp AI. */
export function openAgent(contextId: string) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: contextId }));
}
export function onOpenAgent(listener: (contextId: string) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<string>).detail);
  window.addEventListener(OPEN_EVENT, handler);
  return () => window.removeEventListener(OPEN_EVENT, handler);
}
/** Mở khung Agent và hỏi ngay (dùng cho "@veyra tóm tắt…", "@veyra hỏi…" ở ô soạn tin; không gửi gì cho người chat). */
type AgentQuestion = { text: string; contextId: string; accepted: boolean };
export function askAgent(text: string, contextId: string): boolean {
  const request: AgentQuestion = { text, contextId, accepted: false };
  window.dispatchEvent(new CustomEvent<AgentQuestion>(ASK_EVENT, { detail: request }));
  return request.accepted;
}
export function onAskAgent(listener: (request: AgentQuestion) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<AgentQuestion>).detail);
  window.addEventListener(ASK_EVENT, handler);
  return () => window.removeEventListener(ASK_EVENT, handler);
}
