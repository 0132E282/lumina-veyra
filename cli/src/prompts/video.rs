// Quy trình video. Ba prompt cốt lõi viết thống nhất: kịch bản đặt "nhãn" cho nhân vật và bối cảnh;
// nhân vật và bối cảnh dùng đúng các nhãn đó và mỗi mục có một "DÒNG DÁN" ngắn;
// bước chia video và bước dựng chép nguyên các dòng dán vào mô tả từng cảnh để hình ảnh nhất quán giữa các video.
use super::{filled, head, is_js_space, js_trim};
use serde::Deserialize;

const PASTE_MARK: &str = "DÒNG DÁN:";
const SPLIT_PROMPT: &str = "Chia kịch bản thành các video ngắn (JSON)";

#[derive(Debug, Deserialize)]
pub struct Style {
    label: String,
    direction: String,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Character,
    Setting,
}

pub fn script(idea: &str, style: Option<&Style>, style_labels: &[String]) -> String {
    let extra = match style {
        Some(style) => format!("\nPhong cách video đã chọn: {} ({}). Kịch bản và các cảnh phải hợp với phong cách này.", style.label, style.direction),
        None => format!("\nChọn MỘT phong cách video hợp nhất với ý tưởng trong danh sách: {}. Dòng đầu tiên của câu trả lời ghi đúng dạng: PHONG CÁCH: <tên phong cách>.", style_labels.join("; ")),
    };
    format!("Viết KỊCH BẢN cho video theo ý tưởng: {idea}{extra}

Định dạng bắt buộc (tiếng Việt, ngắn gọn, không giải thích thêm):
TÊN VIDEO: <một dòng>
Ý CHÍNH: <một câu: video muốn kể/truyền đạt điều gì>
NHÂN VẬT: <mỗi nhân vật một nhãn ngắn, ví dụ \"Ong Bi\", \"Cô Mai\"; chỉ nhân vật thật sự xuất hiện, tối đa 3>
BỐI CẢNH: <mỗi địa điểm một nhãn ngắn, ví dụ \"Tổ ong\", \"Vườn hoa\"; tối đa 3>
Rồi các cảnh đánh số. Mỗi cảnh một khối:
Cảnh N · <thời lượng 4-10 giây> · <nhãn bối cảnh> · <nhãn nhân vật có mặt>
Hình: <một hành động chính nhìn thấy được, góc máy>
Lời dẫn: <câu đọc, nếu có>
Phụ đề: <chữ hiện trên màn hình, tối đa 12 từ>

Quy tắc thống nhất: chỉ dùng đúng các nhãn ở hai dòng NHÂN VẬT và BỐI CẢNH trong mọi cảnh (không đổi tên, không thêm nhân vật/địa điểm mới giữa chừng); câu chuyện có mở đầu, phát triển, cao trào, kết; mỗi cảnh chỉ một hành động; tổng thời lượng các cảnh bằng thời lượng video.")
}

/// Người dùng đã nhập ảnh mẫu thì mô tả phải bám theo ảnh (tên tệp để AI nhắc đúng ảnh).
fn reference_note(files: &[String], name: &str) -> String {
    if files.is_empty() {
        return String::new();
    }
    format!("\nNgười dùng đã nhập {} ảnh mẫu {name} ({}). Mô tả phải nhất quán với ảnh mẫu đó, chỉ bổ sung chi tiết còn thiếu từ kịch bản.", files.len(), files[..files.len().min(5)].join(", "))
}

pub fn characters(script: &str, reference_names: &[String]) -> String {
    let extra = reference_note(reference_names, "nhân vật");
    let script = head(script, 5000);
    format!("Từ KỊCH BẢN dưới đây, lập \"HỒ SƠ NHÂN VẬT\" để mọi cảnh vẽ ra cùng một diện mạo.{extra}

Với MỖI nhân vật trong dòng NHÂN VẬT (dùng đúng nhãn đó):
Nhãn: <đúng nhãn trong kịch bản>
Vai trò: <một câu>
Ngoại hình CỐ ĐỊNH: <dáng người/vật, tỉ lệ, kích thước, màu sắc chính kèm mã màu hex, đặc điểm nhận dạng không đổi như họa tiết, số lượng chi/cánh/tai>
Trang phục và phụ kiện CỐ ĐỊNH: <mô tả cụ thể, kèm màu>
Tính cách → cách cử động: <vài ý ngắn: nhanh/chậm, hay làm gì khi vui/lo>
{PASTE_MARK} <MỘT câu tối đa 40 từ, bắt đầu bằng nhãn, gói đủ ngoại hình + trang phục + biểu cảm đặc trưng, để dán nguyên văn vào mọi cảnh>

Không thêm nhân vật không có trong kịch bản; không mô tả bối cảnh ở đây.

KỊCH BẢN:
{script}")
}

pub fn setting(script: &str, reference_names: &[String]) -> String {
    let extra = reference_note(reference_names, "bối cảnh");
    let script = head(script, 5000);
    format!("Từ KỊCH BẢN dưới đây, lập \"HỒ SƠ BỐI CẢNH\" để mọi cảnh cùng một thế giới hình ảnh.{extra}

Với MỖI địa điểm trong dòng BỐI CẢNH (dùng đúng nhãn đó):
Nhãn: <đúng nhãn trong kịch bản>
Không gian: <loại địa điểm, kích thước, bố cục: gì ở tiền cảnh, trung cảnh, hậu cảnh>
Thời điểm và thời tiết: <buổi trong ngày, trời>
Ánh sáng: <hướng, màu, độ mềm>
Bảng màu: <4-5 màu hex chủ đạo>
Vật thể chính: <3-6 vật và vị trí cố định của chúng>
Không khí: <cảm giác, chuyển động nền như mây trôi, lá rung>
{PASTE_MARK} <MỘT câu tối đa 40 từ, bắt đầu bằng nhãn, gói đủ không gian + ánh sáng + màu chủ đạo, để dán nguyên văn vào mọi cảnh>

Không thêm địa điểm không có trong kịch bản; không mô tả nhân vật ở đây.

KỊCH BẢN:
{script}")
}

pub fn split(script: &str, style_label: Option<&str>, characters: &str, setting: &str) -> String {
    let style = filled(style_label)
        .map(|label| format!("\nPhong cách video: {label}; mô tả mỗi video theo đúng nhận dạng thị giác của phong cách này."))
        .unwrap_or_default();
    format!("{SPLIT_PROMPT}\nMô tả của MỖI video phải: (1) nêu nhãn bối cảnh và nhãn nhân vật có mặt; (2) chép NGUYÊN VĂN \"{PASTE_MARK}\" của chúng; (3) mô tả một hành động chính theo đúng cảnh trong kịch bản. Không đổi tên, không đổi ngoại hình giữa các video.\nKịch bản:\n{}{style}\nHồ sơ nhân vật:\n{}\nHồ sơ bối cảnh:\n{}", head(script, 4000), head(characters, 2500), head(setting, 2500))
}

/// Hỏi lại một bước khi câu trả lời không đúng định dạng.
pub fn retry(prompt: &str) -> String {
    format!("{prompt}\nNhắc lại: chỉ trả về MỘT mảng JSON hợp lệ, không thêm chữ hay khối mã.")
}

/// Phần dặn dò của màn Video, app nối vào cuối ngữ cảnh khung Agent.
pub fn guide(duration_seconds: Option<&serde_json::Number>) -> String {
    let seconds = duration_seconds.map_or_else(|| "60".to_owned(), ToString::to_string);
    format!("Khi được nhờ viết kịch bản: dùng các dòng TÊN VIDEO, Ý CHÍNH, NHÂN VẬT (nhãn ngắn), BỐI CẢNH (nhãn ngắn), rồi các cảnh \"Cảnh N · 4-10 giây · nhãn bối cảnh · nhãn nhân vật\" kèm Hình, Lời dẫn, Phụ đề; chỉ dùng đúng các nhãn đó. Khi được nhờ tạo nhân vật hoặc bối cảnh: mỗi mục có Nhãn (đúng nhãn kịch bản), phần ngoại hình/không gian CỐ ĐỊNH kèm mã màu hex, và một dòng \"{PASTE_MARK}\" tối đa 40 từ để dán vào mọi cảnh.\n\nKhi được nhờ chia kịch bản thành video, chỉ trả về MỘT mảng JSON hợp lệ, không khối mã, mỗi phần tử {{\"title\":\"tên ngắn\",\"durationSeconds\":số 4-10,\"description\":\"mô tả hình ảnh và hành động\",\"narration\":\"lời dẫn đọc to của video này, 1-2 câu ngắn vừa đủ thời lượng, tiếng Việt, có thể để chuỗi rỗng\"}}, tổng khoảng {seconds} giây.")
}

/// Các "DÒNG DÁN" trong hồ sơ; không có thì lấy phần đầu hồ sơ.
fn paste_lines(profile: &str) -> String {
    let lines: Vec<String> = profile
        .split('\n')
        .map(js_trim)
        .filter_map(|line| {
            let upper = line.to_uppercase();
            // Vị trí tính trên bản viết hoa rồi cắt trên bản gốc, đúng như bản JavaScript.
            let at = upper.find(PASTE_MARK)?;
            let skip = super::len16(&upper[..at]) + super::len16(PASTE_MARK);
            let units: Vec<u16> = line.encode_utf16().skip(skip).collect();
            let rest = String::from_utf16_lossy(&units);
            let rest = if rest.starts_with('*') {
                rest.trim_start_matches('*').trim_start_matches(is_js_space)
            } else {
                &rest
            };
            Some(js_trim(rest).to_owned()).filter(|text| !text.is_empty())
        })
        .collect();
    if lines.is_empty() {
        head(profile, 600)
    } else {
        head(&lines.join(" "), 1200)
    }
}

/// Khung hình tĩnh mẫu cho nhân vật hoặc bối cảnh.
pub fn scene_still(role: Role, profile: Option<&str>, brief: Option<&str>) -> String {
    let subject = match role {
        Role::Character => {
            "Vẽ nhân vật chính toàn thân, đứng giữa khung, nền đơn giản nhạt, không có chữ"
        }
        Role::Setting => "Vẽ toàn cảnh bối cảnh, không có nhân vật, không có chữ",
    };
    let detail = filled(profile)
        .map(paste_lines)
        .filter(|text| !text.is_empty())
        .or_else(|| filled(brief).map(str::to_owned))
        .unwrap_or_default();
    format!("Chỉ một khung hình tĩnh, không chuyển động. {subject}. {detail}")
}

/// Mô tả một video trong danh sách, kèm phong cách và các dòng dán.
pub fn scene_video(
    description: &str,
    style: Option<&str>,
    character_description: Option<&str>,
    setting_description: Option<&str>,
) -> String {
    let mut parts = vec![description.to_owned()];
    if let Some(style) = filled(style) {
        parts.push(format!("Phong cách: {style}."));
    }
    if let Some(profile) = filled(character_description) {
        parts.push(format!(
            "Nhân vật (giữ đúng ngoại hình này ở mọi video): {}",
            paste_lines(profile)
        ));
    }
    if let Some(profile) = filled(setting_description) {
        parts.push(format!(
            "Bối cảnh (cùng một thế giới ở mọi video): {}",
            paste_lines(profile)
        ));
    }
    parts.join("\n")
}

/// Ảnh tham chiếu; `still` là bản dựng bằng Remotion (một khung tĩnh).
pub fn reference_image(
    role_name: &str,
    style: Option<&str>,
    description: &str,
    still: bool,
) -> String {
    let style = filled(style)
        .map(|style| format!(", phong cách {style}"))
        .unwrap_or_default();
    let prompt = format!(
        "Ảnh tham chiếu {role_name} cho video{style}. {}",
        head(description, 1500)
    );
    if still {
        format!("Chỉ một khung hình tĩnh, không chuyển động, không chữ. Vẽ phẳng 2D bằng Remotion. {prompt}")
    } else {
        prompt
    }
}
