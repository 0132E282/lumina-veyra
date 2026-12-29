// Chữ hiện trên giao diện: gợi ý nhanh, câu hỏi có sẵn và yêu cầu soạn trả lời. Phần dặn AI nằm ở CLI (cli/src/services/prompts).

/** Gợi ý nhanh khi màn hình hiện tại không đăng ký gợi ý riêng. */
export const GENERIC_QUICK_PROMPTS = ['Tóm tắt nội dung đang hiển thị', 'Gợi ý bước tiếp theo'];

/** Gợi ý nhanh trong khung Agent cho một hội thoại đang mở. */
export const THREAD_QUICK_PROMPTS = ['Tóm tắt hội thoại', 'Gợi ý câu trả lời'];
/** Yêu cầu soạn trả lời; chỉ các yêu cầu này được hiện thành nút chọn phương án. */
export const REPLY_REQUESTS = ['Gợi ý câu trả lời'];

/** Câu hỏi có sẵn về hội thoại (lệnh `@veyra tóm tắt`, `@veyra việc cần làm`, `@veyra ai hỏi tôi`). */
export const ASK_REQUESTS = {
  summary: 'Tóm tắt cuộc trò chuyện này thành vài ý chính.',
  todo: 'Liệt kê các việc cần làm, hạn chót và người phụ trách được nhắc trong các tin gần đây.',
  who: 'Có ai đang hỏi, giao việc hoặc nhắc đến tôi mà tôi chưa trả lời không? Nêu rõ ai, hỏi gì.',
};
