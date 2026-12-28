// Sự kiện hệ thống của Zalo (thu hồi: chat.undo, xóa phía mình: chat.delete) từng bị lưu như tin văn bản.
// Chỉ lọc khi hiển thị; không sửa dữ liệu đã lưu.
const PLACEHOLDER = /^\[Nội dung Zalo chưa được hỗ trợ: chat\.(?:undo|delete)(?: \{[^\]]*\})?\]$/;
export function isZaloSystemPlaceholder(text) {
  return typeof text === 'string' && PLACEHOLDER.test(text.trim());
}
