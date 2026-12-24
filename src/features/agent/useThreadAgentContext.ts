import { useAgentContext } from '@/features/agent/agent-context';
import { REPLY_REQUESTS, THREAD_QUICK_PROMPTS } from '@/prompts';

type Line = { sender?: string; text: string; self: boolean };
const RECENT = 15;
const PER_MESSAGE = 300;

/**
 * Ngữ cảnh cho hội thoại đang mở trong hộp thư (mọi kênh): tên hội thoại và vài tin gần nhất đang hiển thị.
 * Khóa gồm kênh + tài khoản + hội thoại nên mỗi hội thoại có cuộc trò chuyện Agent riêng. Không có action ghi dữ liệu.
 */
export function useThreadAgentContext({
  channel,
  accountId,
  threadId,
  name,
  messages,
  disabled,
  onUseReply,
}: {
  channel: string;
  accountId?: string | null;
  threadId?: string | null;
  name?: string;
  messages: readonly Line[];
  /** Khung khác (kênh ngoài) đang hiển thị: hạ ưu tiên để không tranh ngữ cảnh. */ disabled?: boolean;
  /** Đưa câu trả lời của agent vào ô soạn tin của hội thoại đang mở (chưa gửi). */ onUseReply?: (text: string) => void;
}) {
  useAgentContext({
    id: threadId ? `inbox:${channel}:${accountId ?? ''}:${threadId}` : `inbox:${channel}:none`,
    title: threadId && name ? `Hộp thư · ${name}` : 'Hộp thư',
    scope: 'inbox',
    priority: disabled ? -1 : 1,
    actions:
      threadId && onUseReply
        ? [
            {
              label: 'Đưa vào ô soạn tin',
              optionsFor: REPLY_REQUESTS,
              run: (text) => {
                onUseReply(text);
              },
            },
          ]
        : [],
    quickPrompts: threadId ? THREAD_QUICK_PROMPTS : [],
    summary: () => {
      if (!threadId) return 'Chưa mở hội thoại nào trong hộp thư.';
      const recent = messages
        .filter((line) => line.text.trim())
        .slice(-RECENT)
        .map(
          (line) =>
            `${line.self ? 'Tôi' : line.sender || name || 'Đối phương'}: ${line.text.trim().slice(0, PER_MESSAGE)}`,
        );
      return `Kênh: ${channel}\nHội thoại: ${name ?? ''}\nCác tin gần nhất đang hiển thị:\n${recent.join('\n') || '(chưa có tin văn bản)'}`;
    },
  });
}
