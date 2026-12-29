import { sanitizeContext } from '@/features/agent/agent-context';
import { askModel } from '@/features/agent/suggestReplies';
import { buildPrompt } from '@/prompts/build';
import type { VeyraThreadContext } from '@/features/agent/thread-context';

const pad = (value: number) => String(value).padStart(2, '0');
/** Giờ địa phương dạng YYYY-MM-DDTHH:mm (AI trả về cùng dạng này khi đặt lịch). */
const localIso = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export type ParsedSchedule = { text: string; at: number; repeat?: 'DAILY' | 'WEEKLY' };

/**
 * Nhờ AI đọc yêu cầu đặt lịch bằng tiếng Việt (ví dụ "mai 9h gọi lại khách") và trả về giờ nhắc.
 * Chỉ đọc yêu cầu và ngữ cảnh hội thoại đang mở; việc tạo nhắc hẹn do người dùng xác nhận sau đó.
 */
export async function parseSchedule(
  request: string,
  signal: AbortSignal,
  ctx: VeyraThreadContext | null,
): Promise<ParsedSchedule> {
  if (!ctx) throw new Error('Chưa mở hội thoại nào.');
  const now = new Date();
  const context = sanitizeContext(ctx.summary());
  const prompt = await buildPrompt({
    kind: 'schedule',
    localNow: localIso(now),
    weekday: now.getDay(),
    context,
    request,
  });
  const raw = await askModel(prompt, signal);
  return scheduleFromReply(raw);
}

function scheduleFromReply(raw: string): ParsedSchedule {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  let data: { text?: unknown; at?: unknown; repeat?: unknown } = {};
  try {
    data = JSON.parse(json ?? '{}');
  } catch {
    /* báo lỗi bên dưới */
  }
  const at = typeof data.at === 'string' ? new Date(data.at).getTime() : NaN;
  const text = typeof data.text === 'string' ? data.text.trim().slice(0, 300) : '';
  if (!text || !Number.isFinite(at))
    throw new Error('AI chưa hiểu được thời gian. Thử nói rõ hơn, ví dụ: ngày mai 9h gọi lại khách.');
  if (at < Date.now() - 60_000) throw new Error('Thời gian AI đọc được đã qua. Hãy nói rõ ngày giờ.');
  const repeat = data.repeat === 'DAILY' || data.repeat === 'WEEKLY' ? data.repeat : null;
  return { text, at, ...(repeat && { repeat }) };
}
