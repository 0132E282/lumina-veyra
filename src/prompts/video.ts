/**
 * Ba prompt cốt lõi của quy trình video, viết thống nhất: kịch bản đặt "nhãn" cho nhân vật và bối cảnh;
 * nhân vật và bối cảnh dùng đúng các nhãn đó và mỗi mục có một "DÒNG DÁN" ngắn;
 * bước chia video và bước dựng chép nguyên các dòng dán vào mô tả từng cảnh để hình ảnh nhất quán giữa các video.
 */
export const PASTE_MARK = 'DÒNG DÁN:';

export function scriptPrompt(idea: string, extra: string): string {
  return `Viết KỊCH BẢN cho video theo ý tưởng: ${idea}${extra}

Định dạng bắt buộc (tiếng Việt, ngắn gọn, không giải thích thêm):
TÊN VIDEO: <một dòng>
Ý CHÍNH: <một câu: video muốn kể/truyền đạt điều gì>
NHÂN VẬT: <mỗi nhân vật một nhãn ngắn, ví dụ "Ong Bi", "Cô Mai"; chỉ nhân vật thật sự xuất hiện, tối đa 3>
BỐI CẢNH: <mỗi địa điểm một nhãn ngắn, ví dụ "Tổ ong", "Vườn hoa"; tối đa 3>
Rồi các cảnh đánh số. Mỗi cảnh một khối:
Cảnh N · <thời lượng 4-10 giây> · <nhãn bối cảnh> · <nhãn nhân vật có mặt>
Hình: <một hành động chính nhìn thấy được, góc máy>
Lời dẫn: <câu đọc, nếu có>
Phụ đề: <chữ hiện trên màn hình, tối đa 12 từ>

Quy tắc thống nhất: chỉ dùng đúng các nhãn ở hai dòng NHÂN VẬT và BỐI CẢNH trong mọi cảnh (không đổi tên, không thêm nhân vật/địa điểm mới giữa chừng); câu chuyện có mở đầu, phát triển, cao trào, kết; mỗi cảnh chỉ một hành động; tổng thời lượng các cảnh bằng thời lượng video.`;
}

export function characterPrompt(script: string, extra: string): string {
  return `Từ KỊCH BẢN dưới đây, lập "HỒ SƠ NHÂN VẬT" để mọi cảnh vẽ ra cùng một diện mạo.${extra}

Với MỖI nhân vật trong dòng NHÂN VẬT (dùng đúng nhãn đó):
Nhãn: <đúng nhãn trong kịch bản>
Vai trò: <một câu>
Ngoại hình CỐ ĐỊNH: <dáng người/vật, tỉ lệ, kích thước, màu sắc chính kèm mã màu hex, đặc điểm nhận dạng không đổi như họa tiết, số lượng chi/cánh/tai>
Trang phục và phụ kiện CỐ ĐỊNH: <mô tả cụ thể, kèm màu>
Tính cách → cách cử động: <vài ý ngắn: nhanh/chậm, hay làm gì khi vui/lo>
${PASTE_MARK} <MỘT câu tối đa 40 từ, bắt đầu bằng nhãn, gói đủ ngoại hình + trang phục + biểu cảm đặc trưng, để dán nguyên văn vào mọi cảnh>

Không thêm nhân vật không có trong kịch bản; không mô tả bối cảnh ở đây.

KỊCH BẢN:
${script.slice(0, 5000)}`;
}

export function settingPrompt(script: string, extra: string): string {
  return `Từ KỊCH BẢN dưới đây, lập "HỒ SƠ BỐI CẢNH" để mọi cảnh cùng một thế giới hình ảnh.${extra}

Với MỖI địa điểm trong dòng BỐI CẢNH (dùng đúng nhãn đó):
Nhãn: <đúng nhãn trong kịch bản>
Không gian: <loại địa điểm, kích thước, bố cục: gì ở tiền cảnh, trung cảnh, hậu cảnh>
Thời điểm và thời tiết: <buổi trong ngày, trời>
Ánh sáng: <hướng, màu, độ mềm>
Bảng màu: <4-5 màu hex chủ đạo>
Vật thể chính: <3-6 vật và vị trí cố định của chúng>
Không khí: <cảm giác, chuyển động nền như mây trôi, lá rung>
${PASTE_MARK} <MỘT câu tối đa 40 từ, bắt đầu bằng nhãn, gói đủ không gian + ánh sáng + màu chủ đạo, để dán nguyên văn vào mọi cảnh>

Không thêm địa điểm không có trong kịch bản; không mô tả nhân vật ở đây.

KỊCH BẢN:
${script.slice(0, 5000)}`;
}

/** Các "DÒNG DÁN" trong hồ sơ; không có thì lấy phần đầu hồ sơ. */
export function pasteLines(profile: string | undefined, fallbackChars = 600): string {
  if (!profile) return '';
  const lines = profile
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.toUpperCase().includes(PASTE_MARK))
    .map((line) =>
      line
        .slice(line.toUpperCase().indexOf(PASTE_MARK) + PASTE_MARK.length)
        .replace(/^\*+\s*/, '')
        .trim(),
    )
    .filter(Boolean);
  return lines.length ? lines.join(' ').slice(0, 1200) : profile.slice(0, fallbackChars);
}

export const SPLIT_RULE = `Mô tả của MỖI video phải: (1) nêu nhãn bối cảnh và nhãn nhân vật có mặt; (2) chép NGUYÊN VĂN "${PASTE_MARK}" của chúng; (3) mô tả một hành động chính theo đúng cảnh trong kịch bản. Không đổi tên, không đổi ngoại hình giữa các video.`;
