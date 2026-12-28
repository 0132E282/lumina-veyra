# Lumina Veyra

Thiết kế ứng dụng quản lý giao tiếp cá nhân và sản xuất nội dung: **Rust + React TypeScript + SQLite**, desktop **Windows và macOS**, dữ liệu lưu trên máy.

Trạng thái ngày **2026-12-12**: đã có UI desktop AI Video chạy bằng Tauri + React/Vite; đây là lát cắt đầu tiên, chưa tích hợp AI provider, OpenCut renderer, SQLite hay xuất/đăng video. Workspace ban đầu chỉ có tài liệu và không có Git repository.

## Cấu trúc desktop và CLI

`desktop/` chứa React/Vite, Tauri host, workers, và domain crates tại
`desktop/crates/`. `cli/` là package Rust độc lập cho terminal REPL và local
service, tự sở hữu backend AI/provider/keyring/MCP. Hai package nằm trong cùng
Git repository cha nhưng không dùng Cargo source của nhau. Các lệnh pnpm ở
repository root chỉ điều phối build/package.

## Chạy UI desktop AI Video

Tại thư mục gốc, chạy `pnpm install`, sau đó `pnpm run dev` để mở app desktop (app tự chạy API của CLI ngầm); `pnpm veyra` để mở khung chat terminal. Để xem riêng phần React trong trình duyệt, dùng `pnpm run dev:web`. Project demo được lưu cục bộ bằng IndexedDB; dữ liệu chưa được chuyển sang SQLite/Rust core.

Chạy `pnpm run app:update` để dựng Lumina CLI sidecar và đóng gói desktop cùng nhau. `pnpm update` vẫn là lệnh cập nhật dependency JavaScript.

Trong desktop, mục AI mở hoặc đưa cửa sổ Chat AI riêng lên trước. Cửa sổ dùng
AIWorkspace hiện có và kết nối tới CLI service bằng HTTP loopback có token theo
lần chạy. Trên browser, AIWorkspace tiếp tục mở trong giao diện inline.

## Đọc theo thứ tự

1. [Yêu cầu và phạm vi](docs/requirement-analysis.md).
2. [Đánh giá OpenClaw Personal và OpenCut](docs/reference-assessment.md).
3. [Kiến trúc hệ thống](system/architecture.md).
4. [Dữ liệu và hợp đồng IPC](system/data-and-contracts.md).
5. [Khả năng tích hợp từng nền tảng](system/integrations.md).
6. [Editor OpenCut và pipeline video](system/video-pipeline.md).
7. [UI/UX và wireframe](design/ux-ui.md).
8. [Kế hoạch triển khai có traceability](docs/plans/lumina-veyra-full-system-20261212.json).
9. [Ca nghiệm thu dự kiến](docs/repo/acceptance-testcases.md).
10. [Kết quả kiểm tra tài liệu](docs/verification.md).

## Hướng sản phẩm

- Hộp thư thống nhất: email và các kênh chat có connector thực sự hoạt động.
- Tài khoản cá nhân Messenger, Zalo, WhatsApp: có trong thiết kế; mỗi connector phải qua kiểm chứng riêng. API Page/OA/Business không đại diện cho chat cá nhân.
- Media library và editor dựa trên source [OpenCut](https://github.com/opencut-app/opencut), có lớp adapter để giữ stack đã chọn.
- AI Video theo project: nhập kịch bản, rà soát nhân vật/cảnh/hoạt động, tạo batch clip theo tỉ lệ đã chọn, rồi đưa bản nháp sang editor OpenCut để tự nối và chỉnh tiếp. Kết nối AI thật cần chọn provider và xác nhận rõ dữ liệu/chi phí trước khi chạy.
- Luồng nội dung: nhập media → chỉnh video → xuất bản render bất biến → soạn biến thể theo nền tảng → hẹn giờ → theo dõi kết quả từng đích.
- Tự động đăng theo lịch đã thiết lập. Gửi chat/email mặc định do người dùng chủ động; không tự thêm chiến dịch nhắn tin hàng loạt.
- Hoạt động cục bộ khi app đang chạy. Đăng đúng giờ lúc máy tắt cần lịch phía nhà cung cấp hoặc một worker chạy liên tục, được thiết kế là tùy chọn riêng.

## Nguồn đặc tả

Yêu cầu, tiêu chí nghiệm thu, task và traceability nằm trong plan JSON. Các tài liệu `system/` và `design/` giải thích thiết kế mà plan dẫn chiếu. Không coi roadmap của upstream là tính năng đã có.
