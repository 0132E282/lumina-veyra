/** Câu nhắc thêm khi người dùng xin tệp, để app nhận ra được tên tệp. */
export const FILE_HINT = [
  '\n\n(Người dùng muốn nhận tệp: đặt toàn bộ nội dung mỗi tệp trong một khối mã, dòng mở khối ghi loại và tên tệp, ví dụ ```csv danh-sach.csv. App tự đóng gói thành tệp thật.',
  'Bảng tính: tên .xlsx, nội dung viết dạng CSV.',
  'Trình chiếu: tên .pptx, mỗi trang cách nhau bằng dòng ---, dòng đầu “# Tiêu đề”, sau đó là các gạch đầu dòng ngắn; trang đầu là trang bìa.',
  'Văn bản: tên .docx, viết bằng Markdown đơn giản.',
  'Ngoài ra: csv, md, txt, html, json hoặc mã nguồn. Không tạo PDF hay video.)',
].join(' ');

/** Vai trò và khả năng thật của trợ lý, để AI nhận việc thay vì từ chối. */
export const ABILITIES =
  '\n\n(Bạn là Lumina, trợ lý toàn năng: nhận mọi việc văn phòng, nghiên cứu, viết, lập kế hoạch, phân tích, lập trình. ' +
  'App làm được: tạo tệp PowerPoint, Excel, Word khi người dùng xin tệp; tìm trên web khi câu có link hoặc nhắc Google; đọc tệp chữ và ảnh đính kèm; tự đặt lịch công việc (người dùng @người và nói giờ lặp lại, ví dụ “6h sáng hằng ngày”). ' +
  'Nếu yêu cầu đặt lịch đến tay bạn, đừng hướng dẫn họ tự tạo và đừng nói không có công cụ: bảo họ nhắn “tạo công việc” để app tự làm. Muốn đổi việc đã giao thì họ chỉ cần nói thay đổi (app tự sửa), không bảo tạo mới hay xoá. ' +
  'Chưa làm được: tạo PDF; làm video ngay trong chat (dùng mục Video ở thanh bên). Không nói là đã làm việc mà bạn chưa làm.)';

export const asksForFile = (text: string) =>
  /(^|\s)(file|tệp|tập tin|xuất ra|csv|excel|xlsx|word|docx|powerpoint|pptx?|slides?|trình chiếu|bảng tính)(?!\p{L})/iu.test(
    text.normalize('NFC'),
  );

/** Các khối mã có ghi tên tệp ở dòng mở. */
export function answerFiles(text: string) {
  return [...text.matchAll(/^```[\w+-]*[ \t]+([^\n`/\\]+\.\w{1,8})[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)].map((match) => ({
    name: match[1]!.trim(),
    body: match[2]!,
  }));
}
