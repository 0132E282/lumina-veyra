// Prompt của khung Agent bên phải. Mọi câu chữ gửi cho AI nằm trong thư mục `src/prompts`: sửa giọng điệu hay luật ở đây, không rải trong giao diện.

/** Gợi ý nhanh khi màn hình hiện tại không đăng ký gợi ý riêng. */
export const GENERIC_QUICK_PROMPTS = ['Tóm tắt nội dung đang hiển thị', 'Gợi ý bước tiếp theo'];

/** Dặn AI trả về nhiều phương án trả lời, mỗi dòng một phương án (giao diện tách theo "1. ", "2. "…). */
export const REPLY_OPTIONS_RULE =
  'Hãy đưa ra 3 đến 5 phương án trả lời khác nhau về giọng điệu hoặc cách diễn đạt (ví dụ ngắn gọn, thân thiện, lịch sự). Mỗi phương án nằm trên đúng một dòng riêng, bắt đầu bằng số thứ tự và dấu chấm (1., 2., ...). Chỉ viết nội dung tin nhắn sẽ gửi, không giải thích thêm.';

export type AgentHistoryLine = { role: 'user' | 'assistant'; text: string; status: string };

/** Prompt chung của khung Agent: tên màn hình, ngữ cảnh đang hiển thị, tối đa 8 lượt gần nhất rồi câu hỏi. */
export function agentPrompt({
  title,
  summary,
  history,
  request,
}: {
  title: string;
  summary: string;
  history: readonly AgentHistoryLine[];
  request: string;
}): string {
  const lines = history
    .filter((message) => message.status === 'done' && message.text.trim())
    .slice(-8)
    .map((message) => `${message.role === 'user' ? 'Người dùng' : 'Trợ lý'}: ${message.text.trim().slice(0, 2000)}`)
    .join('\n\n');
  return `Bạn là agent gợi ý trong ứng dụng Lumina Veyra. Chỉ gợi ý, không thực hiện hành động nào thay người dùng, không dùng công cụ. Trả lời tiếng Việt trừ khi người dùng yêu cầu ngôn ngữ khác. Khi được nhờ viết hoặc sửa nội dung, chỉ trả về chính nội dung đó, không lời dẫn.\nMàn hình: ${title}\n\n--- Ngữ cảnh đang hiển thị ---\n${summary || '(không có)'}\n\n--- Hội thoại ---\n${lines ? lines + '\n\n' : ''}Người dùng: ${request}\n\nTrợ lý:`;
}
