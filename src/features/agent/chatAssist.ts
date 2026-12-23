import { askModel } from "@/features/agent/suggestReplies";
import { currentAgentContext, sanitizeContext } from "@/features/agent/agent-context";

const BASE = "Bạn là agent gợi ý trong ứng dụng Lumina Veyra. Chỉ đọc ngữ cảnh được cung cấp, không dùng công cụ, không thực hiện hành động nào thay người dùng. Trả lời tiếng Việt, ngắn gọn.";

function contextBlock() {
  const ctx = currentAgentContext("inbox");
  if (!ctx) throw new Error("Chưa mở hội thoại nào.");
  return `Màn hình: ${ctx.title}\n\n--- Các tin gần nhất đang hiển thị ---\n${sanitizeContext(ctx.summary()) || "(không có)"}`;
}

/** Trả lời một câu hỏi về hội thoại đang mở (ai hỏi, việc cần làm, tóm tắt…) bằng văn bản thường. */
export async function askAboutChat(question: string, signal: AbortSignal): Promise<string> {
  const prompt = `${BASE} Chỉ dựa vào các tin dưới đây; không đoán nếu không có thông tin, hãy nói rõ là không thấy. Dùng gạch đầu dòng "- " khi liệt kê, không dùng tiêu đề hay định dạng markdown khác.\n\n${contextBlock()}\n\nYêu cầu: ${question}\n\nTrợ lý:`;
  const text = (await askModel(prompt, signal)).trim();
  if (!text) throw new Error("AI không trả lời nội dung.");
  return text;
}

/** Viết một ghi chú ngắn cho hội thoại đang mở (theo yêu cầu của người dùng, nếu có). */
export async function draftChatNote(request: string, signal: AbortSignal): Promise<string> {
  const prompt = `${BASE} Hãy viết một ghi chú ngắn (tối đa 5 dòng) để người dùng lưu lại về hội thoại này. Chỉ trả về nội dung ghi chú, không lời dẫn.\n\n${contextBlock()}\n\nYêu cầu của người dùng: ${request || "ghi lại các điểm chính cần nhớ"}\n\nGhi chú:`;
  const text = (await askModel(prompt, signal)).trim();
  if (!text) throw new Error("AI không trả lời nội dung.");
  return text.slice(0, 1500);
}
