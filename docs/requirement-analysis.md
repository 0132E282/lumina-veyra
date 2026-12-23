---
title: Yêu cầu Lumina Veyra
description: Phạm vi đã xác nhận, giả định và mục tiêu quản lý giao tiếp cá nhân cùng editor OpenCut.
tags: [requirements, desktop, rust, react, sqlite, opencut]
---

# Yêu cầu và phạm vi

Ngày chốt bản thiết kế: **2026-12-12**. Phân loại: **dự án mới**, cần thiết kế kiến trúc, dữ liệu, UX và kế hoạch nhiều giai đoạn. Workspace hiện chỉ có dữ liệu hoạt động của agent; chưa có ứng dụng để sửa hay di chuyển.

## Bối cảnh được chuẩn hóa

Người dùng muốn xây Lumina Veyra bằng Rust, React TypeScript và SQLite; dựa trên OpenClaw Personal để quản lý email, hội thoại cá nhân Facebook Messenger, Zalo, WhatsApp; đồng thời quản lý video, biên tập bằng source OpenCut, chuẩn bị nội dung và hẹn giờ đăng đa nền tảng. Người dùng đã xác nhận desktop Windows/macOS, dữ liệu lưu trên máy và triển khai connector cá nhân theo khả năng thực tế của từng nền tảng.

Mục tiêu là làm việc trong một không gian: xử lý giao tiếp, chuẩn bị media và đăng nội dung, có thông tin chính xác về tài khoản đang dùng, phạm vi đồng bộ và kết quả thực tế.

## Đã xác nhận

- Stack Rust + React TS + SQLite; desktop Windows và macOS.
- Dữ liệu chính ở máy người dùng; nhiều tài khoản theo từng dịch vụ.
- Email, Messenger cá nhân, Zalo cá nhân, WhatsApp cá nhân đều thuộc phạm vi thiết kế.
- Connector được phát hành theo khả năng thực tế; không hứa tích hợp sâu trước khi kiểm chứng.
- Quản lý video, editor dựa trên [OpenCut](https://github.com/opencut-app/opencut), chuẩn bị nội dung và tự động đăng theo lịch.
- Bổ sung theo yêu cầu ngày 2026-12-12: tạo video bằng AI từ kịch bản, quản lý theo project, chọn loại video/thời lượng, tạo nhiều biến thể, chọn khung hình như video dọc 9:16, và tự lắp ghép bản nháp để tiếp tục chỉnh sửa. Luồng chuẩn bị kịch bản, nhân vật/bối cảnh/hoạt động, ảnh tham chiếu và storyboard nằm trong Chat AI bên phải; workspace chỉnh sửa hiện có giữ Media, preview giữa màn hình, thuộc tính và timeline. Brief trên 1.000 ký tự gửi dưới dạng tệp và người dùng phải duyệt tóm tắt trước khi bắt đầu tạo.
- Bước triển khai được xác nhận hiện tại: dựng UI desktop chạy được cho AI Video; chưa tích hợp nhà cung cấp AI hoặc tạo video thật.
- Người dùng xác nhận thêm voice-over từ kịch bản qua EverAI; sample MP3 dùng nghe thử cục bộ. Voice ID `vi_female_thuytien_mn`, API contract/giá và credential chưa xác minh; chưa gửi API request thật.

## Danh mục yêu cầu

ID, AC, task và test chuẩn nằm trong [plan JSON](plans/lumina-veyra-full-system-20261212.json). Bảng này diễn giải phạm vi; ưu tiên là đề xuất triển khai.

| ID | Kết quả cần đạt | Ưu tiên |
|---|---|---|
| REQ-001 | App desktop Windows/macOS với Rust, React TS và SQLite | P0 |
| REQ-002 | Nhiều tài khoản, trạng thái kết nối và capability chính xác | P0 |
| REQ-003 | Gmail đọc, tìm hội thoại, soạn/trả lời và thao tác thư được cấp quyền | P0 |
| REQ-004 | Outlook qua connector riêng với đồng bộ gia tăng | P1 |
| REQ-005 | Hộp thư hợp nhất, bộ lọc kênh/tài khoản và unread có nguồn rõ | P0 |
| REQ-006 | Messenger cá nhân qua connector được kiểm chứng | P1 |
| REQ-007 | Zalo cá nhân qua connector được kiểm chứng | P1 |
| REQ-008 | WhatsApp cá nhân qua connector được kiểm chứng | P1 |
| REQ-009 | Danh bạ, nhãn, ghi chú và tìm kiếm cục bộ | P1 |
| REQ-010 | Offline, reconnect, dedup và phục hồi đồng bộ | P0 |
| REQ-011 | Lưu bí mật ngoài frontend/DB nội dung; bảo vệ nội dung không tin cậy | P0 |
| REQ-012 | Thông báo desktop, tray và điều khiển chạy nền | P1 |
| REQ-013 | Media library: nhập, phân loại, metadata, proxy và relink | P0 |
| REQ-014 | Tích hợp source OpenCut qua lớp editor adapter có kiểm chứng | P0 |
| REQ-015 | Timeline nhiều track, cắt/ghép, trim, undo/redo và autosave | P0 |
| REQ-016 | Text, ảnh phủ, âm thanh, phụ đề thủ công/SRT và preset tỉ lệ | P1 |
| REQ-017 | Xuất video nền, tiến độ, hủy và kết quả render bất biến | P0 |
| REQ-018 | Bản nháp bài đăng và biến thể riêng theo đích | P0 |
| REQ-019 | Lịch đăng bền vững, múi giờ, mất mạng/ngủ máy và tránh đăng trùng | P0 |
| REQ-020 | Connector đăng nội dung đa nền tảng theo capability thực tế | P1 |
| REQ-021 | Tự động hóa chuỗi render → chuẩn bị → đăng, có lịch sử | P1 |
| REQ-022 | Backup/restore, retention, export và xóa dữ liệu cục bộ | P0 |
| REQ-023 | Đóng gói, cập nhật có chữ ký, chẩn đoán và kiểm chứng đa OS | P0 |
| REQ-024 | UI tiếng Việt, phím tắt, accessibility, màn hình editor riêng | P0 |
| REQ-025 | Kế thừa OpenClaw Personal có chọn lọc; bridge OpenClaw tùy chọn | P1 |
| REQ-026 | AI phân tích kịch bản thành nhân vật, bối cảnh, hoạt động và shot list có thể xem/sửa trước khi tạo | P0 |
| REQ-027 | AI tạo nhiều video/biến thể theo batch, giữ cấu hình project và tỉ lệ 9:16, 16:9, 1:1 | P0 |
| REQ-028 | Project lưu kịch bản, nhân vật, bối cảnh, media AI, trạng thái từng job và bản dựng để tiếp tục sau này | P0 |
| REQ-029 | Tạo timeline OpenCut từ các clip được duyệt, tự nối/dựng nháp và xuất bản render bất biến | P0 |
| REQ-030 | Tạo voice-over EverAI từ kịch bản đã chọn; xác minh giọng, dữ liệu, credential và chi phí trước khi gọi | P1 |

## Giả định thiết kế

- Một người sử dụng trong một OS profile; chưa có multi-user/RBAC hoặc đồng bộ nhiều máy.
- Email MVP bắt đầu bằng Gmail; Outlook giai đoạn kế tiếp. Đây là thứ tự đề xuất, không bỏ Outlook.
- Mục tiêu đích đăng ban đầu đề xuất: YouTube, Facebook Page, Instagram professional; TikTok phụ thuộc điều kiện sản phẩm/API. Facebook profile và Zalo nhật ký cá nhân là các khả năng cần nghiên cứu riêng.
- Editor nền tảng là OpenCut; nhánh rewrite và classic được đánh giá riêng, chưa coi là thư viện nhúng ổn định.
- AI tạo video từ kịch bản đã được yêu cầu và thuộc phạm vi cần lập kế hoạch. AI provider, điều khoản dữ liệu, chi phí, model hỗ trợ shot/character consistency và quyền thương mại chưa được chọn; phải chốt trước khi gọi dịch vụ thật. AI tạo phụ đề và trả lời chat tự động chưa được xác nhận.
- Không tự gửi email/chat do agent suy ra; thao tác gửi thủ công và lịch đăng nội dung là hai loại hành động khác nhau.

## Điểm cần quyết định khi triển khai nhánh phụ thuộc

- Quy mô media/hộp thư và cấu hình máy tối thiểu: dùng bộ dữ liệu thử đề xuất trong kiến trúc, điều chỉnh sau phép đo.
- Đích đăng ưu tiên cụ thể: đề xuất YouTube trước; chỉ bật connector khi tài khoản và quyền đã kiểm chứng.
- Có cần đăng đúng giờ khi máy tắt hay không: mặc định chạy cục bộ và thể hiện lịch bị lỡ; worker online là tùy chọn ngoài MVP.
- Nhà cung cấp AI tạo ảnh/video và giới hạn chi phí, quyền sử dụng dữ liệu/đầu ra: chưa chọn. EverAI được nêu cho voice-over nhưng endpoint/voice ID `vi_female_thuytien_mn`, giá/credit, data terms và credential path vẫn phải xác minh. Thiết kế phải giữ adapter theo provider và hiển thị thông tin dữ liệu gửi đi trước khi tạo.
- Chế độ mã hóa toàn bộ nội dung trên đĩa: MVP đề xuất dùng bảo vệ OS/đĩa và kho bí mật OS; không quảng cáo DB đã được mã hóa.

Các điểm trên không chặn việc hoàn thiện thiết kế. Task liên quan phải giữ điều kiện/gate trước khi phát hành; không coi chưa trả lời là chấp thuận chi phí hoặc dịch vụ bên ngoài.

## Ngoài phạm vi lát cắt AI Video hiện tại

Kết nối provider tạo ảnh/video, gửi dữ liệu project lên dịch vụ, tạo ảnh/video, OpenCut editor adapter, export video và đăng TikTok vẫn cần gate. EverAI voice-over thuộc phạm vi được yêu cầu nhưng chưa thể gọi thật cho đến khi API/voice/chi phí/credential/data consent được xác minh. Các phần này vẫn thuộc mục tiêu sản phẩm rộng hơn nhưng cần lựa chọn provider, hợp đồng dữ liệu/chi phí và spike editor trước khi triển khai. Mobile, SaaS nhiều người dùng, cloud sync toàn hộp thư, gọi thoại/video, chiến dịch spam, thu thập tin nhắn trái phép, clone toàn bộ tính năng CapCut và thư viện nhạc trả phí vẫn ngoài phạm vi đã xác nhận.
