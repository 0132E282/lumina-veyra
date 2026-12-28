import { sanitizeContext } from '@/features/agent/agent-context';
import { askModel } from '@/features/agent/suggestReplies';
import { buildPrompt } from '@/prompts/build';
import type { VeyraThreadContext } from '@/features/agent/thread-context';

/** Viết một ghi chú ngắn cho hội thoại đang mở (theo yêu cầu của người dùng, nếu có). */
export async function draftChatNote(request: string, signal: AbortSignal, ctx: VeyraThreadContext | null): Promise<string> {
  if (!ctx) throw new Error('Chưa mở hội thoại nào.');
  const prompt = await buildPrompt({
    kind: 'chat_note',
    title: ctx.title,
    context: sanitizeContext(ctx.summary()),
    request,
  });
  const text = (await askModel(prompt, signal)).trim();
  if (!text) throw new Error('AI không trả lời nội dung.');
  return text.slice(0, 1500);
}
