import { sanitizeContext } from '@/features/agent/agent-context';
import {
  cancelChat,
  getAiState,
  getBrowserGoogleKey,
  isModelReady,
  modelOption,
  pollChat,
  startChat,
} from '@/features/ai/aiCli';
import { googleChat } from '@/features/chat/googleChat';
import { buildPrompt, type ReplyRequest } from '@/prompts/build';
import type { VeyraThreadContext } from '@/features/agent/thread-context';

const MAX_WAIT_MS = 120_000;

/** Tách các dòng "1. …" thành phương án; ít hơn hai dòng thì coi như AI không trả đúng định dạng. */
export function parseReplyOptions(text: string): string[] {
  const found = text
    .split('\n')
    .map(
      (line) =>
        /^\s*(?:\d{1,2}[.)]|[-•*])\s+(.+?)\s*$/
          .exec(line)?.[1]
          ?.replace(/^["“](.*)["”]$/, '$1')
          .trim() ?? '',
    )
    .filter(Boolean);
  return found.length >= 2 ? found.slice(0, 5) : [];
}

/**
 * Hỏi AI nền (không qua khung Agent) để lấy 3–5 phương án trả lời cho hội thoại đang mở.
 * Nguồn: ngữ cảnh hội thoại đang hiển thị (agent-context) và model AI đã chọn; không ghi gì xuống đĩa, không gửi gì cho người chat.
 */
/** Nhãn nền tảng/mô hình mà askModel sẽ dùng ngay lúc này (cùng logic chọn với askModel); null nếu chưa kết nối AI nào. */
export function aiSourceLabel(): string | null {
  const ai = getAiState();
  const option = modelOption(ai.model);
  if (isModelReady(ai.providers, option) && option) {
    const detail = option.model ? option.label : '';
    switch (option.provider) {
      case 'claude':
        return option.label;
      case 'codex':
        return detail ? `ChatGPT · ${detail}` : 'ChatGPT';
      case 'anthropic':
        return `Claude API · ${option.label}`;
      case 'openai':
        return `ChatGPT API · ${option.label}`;
      default:
        return option.label;
    }
  }
  return getBrowserGoogleKey() ? 'Gemini' : null;
}

/** Gọi model AI đã chọn trong Cài đặt, chạy nền (không qua khung Agent) và trả về nguyên văn câu trả lời. */
export async function askModel(prompt: string, signal: AbortSignal, web = false): Promise<string> {
  const ai = getAiState();
  const option = modelOption(ai.model);
  const ready = isModelReady(ai.providers, option);
  const browserKey = getBrowserGoogleKey();
  if (!ready && browserKey && !web) return googleChat(browserKey, prompt, signal);
  if (!option || !ready) throw new Error('Chưa kết nối AI. Kết nối ở Cài đặt.');
  const requestId = crypto.randomUUID();
  await startChat(requestId, option, ai.effort, prompt, false, [], web);
  const started = Date.now();
  for (;;) {
    if (signal.aborted) {
      void cancelChat(requestId).catch(() => undefined);
      throw new Error('Đã hủy.');
    }
    if (Date.now() - started > MAX_WAIT_MS) {
      void cancelChat(requestId).catch(() => undefined);
      throw new Error('AI trả lời quá lâu. Thử lại sau.');
    }
    const poll = await pollChat(requestId);
    if (poll.status === 'done') return poll.text;
    if (poll.status === 'error') throw new Error(poll.error || 'AI chưa trả lời được.');
    if (poll.status === 'cancelled') throw new Error('Đã hủy.');
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}

/**
 * Hỏi AI nền (không qua khung Agent) để lấy 3–5 phương án trả lời cho hội thoại đang mở.
 * Nguồn: ngữ cảnh hội thoại đang hiển thị (agent-context) và model AI đã chọn; không ghi gì xuống đĩa, không gửi gì cho người chat.
 */
export async function suggestReplies(
  request: ReplyRequest,
  signal: AbortSignal,
  quoted: { sender: string; text: string } | null | undefined,
  ctx: VeyraThreadContext | null,
  /** Các phương án đã hiện: AI được nhờ đề xuất cách viết khác. */
  previous: readonly string[] = [],
): Promise<string[]> {
  if (!ctx) throw new Error('Chưa mở hội thoại nào để gợi ý.');
  const prompt = await buildPrompt({
    kind: 'reply_suggestion',
    ...(previous.length ? { previous: [...previous] } : {}),
    title: ctx.title,
    context: sanitizeContext(ctx.summary()),
    request,
    quoted: quoted ? { sender: quoted.sender, text: sanitizeContext(quoted.text) } : null,
  });
  const options = parseReplyOptions(await askModel(prompt, signal));
  if (!options.length) throw new Error('AI không trả về danh sách phương án. Thử lại.');
  return options;
}
