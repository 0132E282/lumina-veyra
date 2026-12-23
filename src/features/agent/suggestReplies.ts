import { cancelChat, getAiState, getBrowserGoogleKey, isModelReady, modelOption, pollChat, startChat } from "@/features/ai/aiCli";
import { googleChat } from "@/features/chat/googleChat";
import { currentAgentContext, sanitizeContext } from "@/features/agent/agent-context";

const RULE = "Hãy đưa ra 3 đến 5 phương án trả lời khác nhau về giọng điệu hoặc cách diễn đạt (ví dụ ngắn gọn, thân thiện, lịch sự). Mỗi phương án nằm trên đúng một dòng riêng, bắt đầu bằng số thứ tự và dấu chấm (1., 2., ...). Chỉ viết nội dung tin nhắn sẽ gửi, không giải thích thêm.";
const MAX_WAIT_MS = 120_000;

/** Tách các dòng "1. …" thành phương án; ít hơn hai dòng thì coi như AI không trả đúng định dạng. */
export function parseReplyOptions(text: string): string[] {
  const found = text.split("\n").map((line) => /^\s*(?:\d{1,2}[.)]|[-•*])\s+(.+?)\s*$/.exec(line)?.[1]?.replace(/^["“](.*)["”]$/, "$1").trim() ?? "").filter(Boolean);
  return found.length >= 2 ? found.slice(0, 5) : [];
}

/**
 * Hỏi AI nền (không qua khung Agent) để lấy 3–5 phương án trả lời cho hội thoại đang mở.
 * Nguồn: ngữ cảnh hội thoại đang hiển thị (agent-context) và model AI đã chọn; không ghi gì xuống đĩa, không gửi gì cho người chat.
 */
/** Gọi model AI đã chọn trong Cài đặt, chạy nền (không qua khung Agent) và trả về nguyên văn câu trả lời. */
export async function askModel(prompt: string, signal: AbortSignal): Promise<string> {
  const ai = getAiState();
  const option = modelOption(ai.model);
  const ready = isModelReady(ai.providers, option);
  const browserKey = getBrowserGoogleKey();
  if (!ready && browserKey) return googleChat(browserKey, prompt, signal);
  if (!option || !ready) throw new Error("Chưa kết nối AI. Kết nối ở Cài đặt.");
  const requestId = crypto.randomUUID();
  await startChat(requestId, option, ai.effort, prompt, false);
  const started = Date.now();
  for (;;) {
    if (signal.aborted) { void cancelChat(requestId).catch(() => undefined); throw new Error("Đã hủy."); }
    if (Date.now() - started > MAX_WAIT_MS) { void cancelChat(requestId).catch(() => undefined); throw new Error("AI trả lời quá lâu. Thử lại sau."); }
    const poll = await pollChat(requestId);
    if (poll.status === "done") return poll.text;
    if (poll.status === "error") throw new Error(poll.error || "AI chưa trả lời được.");
    if (poll.status === "cancelled") throw new Error("Đã hủy.");
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}

/**
 * Hỏi AI nền (không qua khung Agent) để lấy 3–5 phương án trả lời cho hội thoại đang mở.
 * Nguồn: ngữ cảnh hội thoại đang hiển thị (agent-context) và model AI đã chọn; không ghi gì xuống đĩa, không gửi gì cho người chat.
 */
export async function suggestReplies(request: string, signal: AbortSignal, quoted?: { sender: string; text: string } | null): Promise<string[]> {
  const ctx = currentAgentContext("inbox");
  if (!ctx) throw new Error("Chưa mở hội thoại nào để gợi ý.");
  const prompt = `Bạn là agent gợi ý trong ứng dụng Lumina Veyra. Chỉ gợi ý, không thực hiện hành động nào thay người dùng, không dùng công cụ. Trả lời tiếng Việt trừ khi người dùng yêu cầu ngôn ngữ khác.\nMàn hình: ${ctx.title}\n\n--- Ngữ cảnh đang hiển thị ---\n${sanitizeContext(ctx.summary()) || "(không có)"}\n\n${quoted?.text.trim() ? `--- Người dùng đang trả lời riêng tin này (các phương án phải đáp lại đúng tin này) ---\n${quoted.sender || "Đối phương"}: ${sanitizeContext(quoted.text).slice(0, 800)}\n\n` : ""}Người dùng: ${request}\n\n${RULE}\n\nTrợ lý:`;
  const options = parseReplyOptions(await askModel(prompt, signal));
  if (!options.length) throw new Error("AI không trả về danh sách phương án. Thử lại.");
  return options;
}
