import { useAgentContext } from "@/features/agent/agent-context";

type Line = { sender?: string; text: string; self: boolean };
const RECENT = 8;
const PER_MESSAGE = 800;

/**
 * Ngữ cảnh cho hội thoại đang mở trong hộp thư (mọi kênh): tên hội thoại và vài tin gần nhất đang hiển thị.
 * Khóa gồm kênh + tài khoản + hội thoại nên mỗi hội thoại có cuộc trò chuyện Agent riêng. Không có action ghi dữ liệu.
 */
export function useThreadAgentContext({ channel, accountId, threadId, name, messages, disabled }: { channel: string; accountId?: string | null; threadId?: string | null; name?: string; messages: readonly Line[]; /** Khung khác (kênh ngoài) đang hiển thị: hạ ưu tiên để không tranh ngữ cảnh. */ disabled?: boolean }) {
  useAgentContext({
    id: threadId ? `inbox:${channel}:${accountId ?? ""}:${threadId}` : `inbox:${channel}:none`,
    title: threadId && name ? `Hộp thư · ${name}` : "Hộp thư",
    scope: "inbox",
    priority: disabled ? -1 : 1,
    quickPrompts: threadId ? ["Tóm tắt hội thoại", "Gợi ý câu trả lời", "Soạn trả lời lịch sự"] : [],
    summary: () => {
      if (!threadId) return "Chưa mở hội thoại nào trong hộp thư.";
      const recent = messages.filter((m) => m.text.trim()).slice(-RECENT).map((m) => `${m.self ? "Tôi" : m.sender || name || "Đối phương"}: ${m.text.trim().slice(0, PER_MESSAGE)}`);
      return `Kênh: ${channel}\nHội thoại: ${name ?? ""}\nCác tin gần nhất đang hiển thị:\n${recent.join("\n") || "(chưa có tin văn bản)"}`;
    },
  });
}
