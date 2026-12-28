import { useAgentContext } from '@/features/agent/agent-context';
import { REPLY_REQUESTS, THREAD_QUICK_PROMPTS } from '@/features/agent/quickPrompts';
import { makeVeyraThreadContext } from '@/features/agent/thread-context';

type Line = { sender?: string; text: string; self: boolean };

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
  popup,
  onUseReply,
}: {
  channel: string;
  accountId?: string | null;
  threadId?: string | null;
  name?: string;
  messages: readonly Line[];
  /** Khung khác (kênh ngoài) đang hiển thị: hạ ưu tiên để không tranh ngữ cảnh. */ disabled?: boolean;
  /** Popup được focus sẽ ưu tiên ngữ cảnh riêng trên màn hình hiện tại. */ popup?: boolean;
  /** Đưa câu trả lời của agent vào ô soạn tin của hội thoại đang mở (chưa gửi). */ onUseReply?: (text: string) => void;
}) {
  const context = makeVeyraThreadContext({ channel, accountId, threadId, name, messages });
  useAgentContext({
    id: context?.id ?? `inbox:${channel}:none`,
    title: context?.title ?? 'Hộp thư',
    scope: popup && !disabled ? undefined : popup ? 'inactive-chat-popup' : 'inbox',
    priority: popup && !disabled ? 2 : disabled ? -1 : 1,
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
    summary: () => context?.summary() ?? 'Chưa mở hội thoại nào trong hộp thư.',
  });
}
