import { askModel } from "@/features/agent/suggestReplies";
import { currentAgentContext, sanitizeContext } from "@/features/agent/agent-context";

export type ParsedSchedule = { text: string; at: number; repeat?: "DAILY" | "WEEKLY" };

const pad = (value: number) => String(value).padStart(2, "0");
const localIso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
const WEEKDAYS = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];

/**
 * Nhờ AI đọc yêu cầu đặt lịch bằng tiếng Việt (ví dụ "mai 9h gọi lại khách") và trả về giờ nhắc.
 * Chỉ đọc yêu cầu và ngữ cảnh hội thoại đang mở; việc tạo nhắc hẹn do người dùng xác nhận sau đó.
 */
export async function parseSchedule(request: string, signal: AbortSignal): Promise<ParsedSchedule> {
  const now = new Date();
  const ctx = currentAgentContext("inbox");
  const context = ctx ? sanitizeContext(ctx.summary()) : "";
  const prompt = `Bạn là bộ đọc yêu cầu đặt lịch nhắc hẹn trong ứng dụng Lumina Veyra. Không dùng công cụ.\\nBây giờ là ${localIso(now)} (${WEEKDAYS[now.getDay()]}), múi giờ của người dùng. Giờ không nói rõ buổi thì chọn thời điểm hợp lý sắp tới.\\n${context ? `\\n--- Ngữ cảnh hội thoại ---\\n${context}\\n` : ""}\\nYêu cầu: ${request || "(trống)"}\\n\\nChỉ trả về đúng một đối tượng JSON, không giải thích, không dùng khối mã, theo dạng: {"text":"nội dung nhắc ngắn gọn","at":"YYYY-MM-DDTHH:mm","repeat":"NONE"}. "at" là giờ địa phương trong tương lai. "repeat" chỉ là NONE, DAILY hoặc WEEKLY.`;
  const raw = await askModel(prompt, signal);
  const json = /\\{[\\s\\S]*\\}/.exec(raw)?.[0];
  let data: { text?: unknown; at?: unknown; repeat?: unknown } = {};
  try { data = json ? JSON.parse(json) : {}; } catch { /* báo lỗi bên dưới */ }
  const at = typeof data.at === "string" ? new Date(data.at).getTime() : NaN;
  const text = typeof data.text === "string" ? data.text.trim().slice(0, 300) : "";
  if (!text || !Number.isFinite(at)) throw new Error("AI chưa hiểu được thời gian. Thử nói rõ hơn, ví dụ: ngày mai 9h gọi lại khách.");
  if (at < Date.now() - 60_000) throw new Error("Thời gian AI đọc được đã qua. Hãy nói rõ ngày giờ.");
  const repeat = data.repeat === "DAILY" || data.repeat === "WEEKLY" ? data.repeat : undefined;
  return { text, at, ...(repeat ? { repeat } : {}) };
}
