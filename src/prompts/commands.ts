// Hướng dẫn kèm theo các lệnh `/write`, `/message`, `/summary` của Lumina AI trong ô soạn tin (xem features/chat/ai-commands.ts).
export const COMMAND_INSTRUCTIONS = {
  write:
    'Soạn đúng một bản nháp theo yêu cầu. Chỉ trả về nội dung để gửi, không tiêu đề, lời dẫn, Markdown hay phương án khác. Không gửi đi. Không bịa thông tin.',
  summary: 'Tóm tắt nội dung thành các ý chính. Chỉ dùng thông tin được cung cấp.',
} as const;
