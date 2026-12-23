import { askModel } from "@/features/agent/suggestReplies";
import { currentAgentContext, sanitizeContext } from "@/features/agent/agent-context";
import { chatNotePrompt } from "@/prompts";

/** Viết một ghi chú ngắn cho hội thoại đang mở (theo yêu cầu của người dùng, nếu có). */
export async function draftChatNote(request: string, signal: AbortSignal): Promise<string> {
  const ctx = currentAgentContext("inbox");
  if (!ctx) throw new Error("Chưa mở hội thoại nào.");
  const prompt = chatNotePrompt({ title: ctx.title, context: sanitizeContext(ctx.summary()), request });
  const text = (await askModel(prompt, signal)).trim();
  if (!text) throw new Error("AI không trả lời nội dung.");
  return text.slice(0, 1500);
}
