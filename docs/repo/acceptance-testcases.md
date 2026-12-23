---
title: Ca nghiệm thu Lumina Veyra
description: Testcase thiết kế từ yêu cầu và business rules; tất cả chưa chạy.
tags: [testcases, acceptance, native, opencut]
---

# Ca nghiệm thu dự kiến

**Trạng thái tất cả: Not Run.** Chưa có ứng dụng để chạy; không có kết quả provider/native/build. Test dữ liệu/tài khoản thật chỉ thực hiện trong kịch bản được cho phép ở giai đoạn implementation.

Nguồn chuẩn AC và task: [plan](../plans/lumina-veyra-full-system-20261212.json). Test contract/mock không thay thế account thật hoặc native app. Mỗi test khi chạy lưu version app/upstream, OS/architecture, fixture, bước thực tế, expected/actual, ảnh hoặc API capture đã redact trong `.agents/storage/`; không ghi token/cookie/body riêng tư.

## Fixture và môi trường đề xuất

- Windows x64 và macOS Apple Silicon: native app/webview/vault/dialog/notification. macOS Intel có lane riêng nếu công bố hỗ trợ.
- Dataset synthetic: 2 account/provider, 100.000 messages, timestamps trùng, labels/folders và Unicode Việt/Anh; không dùng thư thật cho performance fixture.
- Media synthetic/được phép: MP4 1080p, MOV có rotation, VFR, 29.97 rational FPS, audio khác sample rate, text Việt, SRT lỗi/đúng; project mẫu 10 phút. Record hash thay vì phụ thuộc file riêng tư.
- Fault injection: offline, 401/403/429, accepted-then-timeout, disk full, kill tại transaction/dispatch/render, clock jump và wake from sleep.
- Mục tiêu hiệu năng là đề xuất trong kiến trúc; phải chốt corpus/hardware trước đánh giá và không đổi ngưỡng chỉ để pass.

## Test theo yêu cầu và quy tắc

### TST-001 — REQ-001

- AC: AC-001. Task: TASK-001, TASK-002, TASK-003, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Bản native cài/mở/thoát trên Windows x64 và macOS Apple Silicon; UI React gọi Rust và persisted state dùng SQLite local; Intel chỉ quảng cáo sau lane riêng.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-002 — REQ-002

- AC: AC-002. Task: TASK-004, TASK-005, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Hai account cùng provider không lẫn data; mỗi action phản ánh capability implementation + grant thực tế; session tồn tại không tự coi là connected.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-003 — REQ-003

- AC: AC-003. Task: TASK-006, TASK-008, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Tài khoản Gmail test thật hoàn thành OAuth, initial/incremental sync, đọc/reply/attachment và xử lý scope thiếu; không gửi tin ngoài kịch bản người dùng đã cho phép khi chạy test.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-004 — REQ-004

- AC: AC-004. Task: TASK-009, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Outlook test thật đồng bộ hai folder với cursor riêng, update/delete/move và reconnect không trùng hay mất dữ liệu đã xác nhận.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-005 — REQ-005

- AC: AC-005. Task: TASK-007, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Inbox page 50 lọc theo account/kênh, chọn hội thoại không lẫn account; unread unknown khác 0; nguồn chưa connector không tạo tin/số đếm giả.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-006 — REQ-006

- AC: AC-006. Task: TASK-012, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Messenger personal đọc/gửi trong account test được phép, mô tả coverage/E2EE/session expiry và pass account isolation; fallback launcher không tính là tích hợp sâu đạt.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-007 — REQ-007

- AC: AC-007. Task: TASK-013, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Zalo personal đọc/gửi trong account test được phép; coverage history, reconnect và multi-account có evidence; không dùng OA thay personal.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-008 — REQ-008

- AC: AC-008. Task: TASK-014, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: WhatsApp personal auth/read/send/logout được kiểm chứng với account test được phép; không dùng Business Platform thay personal; dependency/license được chốt.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-009 — REQ-009

- AC: AC-009. Task: TASK-010, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Tìm kiếm corpus Việt/Anh và filter account đúng; link danh bạ chỉ khi người dùng chọn; không tự merge theo tên/avatar; không index bí mật.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-010 — REQ-010

- AC: AC-010. Task: TASK-003, TASK-005, TASK-006, TASK-008, TASK-009, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Replay sync page sau crash không nhân đôi; cursor cùng transaction dữ liệu; offline vẫn đọc cache/soạn draft; stale và pending rõ ràng.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-011 — REQ-011

- AC: AC-011. Task: TASK-002, TASK-004, TASK-008, TASK-029, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Frontend/DB content/log/diagnostic không lộ token; custom IPC kiểm resource scope; HTML/remote image/native command và path traversal có negative tests.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-012 — REQ-012

- AC: AC-012. Task: TASK-011, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Tray close khác Quit; thông báo native theo setting/mute/lock; không có lời hứa job tiếp tục sau Quit khi không daemon.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-013 — REQ-013

- AC: AC-013. Task: TASK-016, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Import video/ảnh/audio hợp lệ thành asset quản lý, proxy metadata có state; media thiếu có relink kiểm identity; delete không xóa file nguồn ngoài app.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-014 — REQ-014

- AC: AC-014. Task: TASK-015, TASK-017, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Pin source OpenCut, notices và patch manifest; adapter có capability và document version; import/edit/save/reopen/export spike pass native hai OS trước nghiệm thu.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-015 — REQ-015

- AC: AC-015. Task: TASK-015, TASK-017, TASK-018, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Project có 2 video track, audio và text thực hiện split/trim/move/delete, undo/redo; mở lại khớp revision và autosave lỗi không mất dirty state.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-016 — REQ-016

- AC: AC-016. Task: TASK-019, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Text Việt, overlay, volume/mute/fade và nhập/sửa SRT hiển thị/ra file đúng trên fixture; preset 9:16,16:9,1:1 không stretch sai.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-017 — REQ-017

- AC: AC-017. Task: TASK-015, TASK-020, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Export đúng project revision, output được probe/hash trước ready; cancel/crash không sinh artifact ready giả; UI inbox dùng được trong khi export.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-018 — REQ-018

- AC: AC-018. Task: TASK-021, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Mỗi target giữ account/destination/caption/privacy/media riêng; preview đúng variant; sửa variant tăng revision và invalidates approval cũ.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-019 — REQ-019

- AC: AC-019. Task: TASK-022, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Lịch giữ UTC + timezone, grant đúng snapshot; restart/clock jump/misfire/429/401/unknown và cancel race xử lý theo state machine; không tự blind retry publish.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-020 — REQ-020

- AC: AC-020. Task: TASK-023, TASK-024, TASK-025, TASK-026, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: YouTube và Facebook Page có real-account acceptance khi được cho phép; Instagram bật sau media-transfer gate; TikTok chỉ bật nếu eligibility hợp lệ; personal profile chưa hỗ trợ hiển thị rõ, không báo tất cả nền tảng đã làm được.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-021 — REQ-021

- AC: AC-021. Task: TASK-027, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Rule render→prepare→schedule chạy trên action allowlist; dry-run không network write; event dedup, loop guard và lịch sử rule version rõ.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-022 — REQ-022

- AC: AC-022. Task: TASK-003, TASK-028, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Backup snapshot/manifest nhất quán, checksum và restore sang thư mục mới; secret không trong backup mặc định; restored schedules pause/reconcile; xóa local không xóa remote.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-023 — REQ-023

- AC: AC-023. Task: TASK-031, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: CI kiểm Rust/TS/contracts/native fixtures, artifacts Windows/macOS có signing/update validation và schema compatibility; diagnostics opt-in/redacted.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-024 — REQ-024

- AC: AC-024. Task: TASK-001, TASK-007, TASK-011, TASK-018, TASK-021, TASK-029, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: 17 màn hình đặc tả có loading/empty/error/offline/permission/unknown phù hợp; tiếng Việt, keyboard, focus/200% scale và contrast được kiểm có evidence.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-025 — REQ-025

- AC: AC-025. Task: TASK-013, TASK-030, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Core email/editor/publishing chạy khi không cài OpenClaw; bridge optional có version/auth/scope; source reuse chỉ sau license gate và không duplicate business logic TS/Rust.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-026 — BR-001

- AC: AC-026. Task: TASK-008, TASK-021, TASK-022, TASK-023, TASK-024, TASK-025, TASK-026, TASK-027, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Sửa content/media/target/time làm grant cũ vô hiệu; scheduler chỉ chạy grant còn hợp lệ.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-027 — BR-002

- AC: AC-027. Task: TASK-005, TASK-008, TASK-012, TASK-013, TASK-014, TASK-022, TASK-023, TASK-024, TASK-025, TASK-027, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Timeout/crash sau dispatch giữ unknown; reconcile trước retry; thiếu remote evidence chuyển needs_review.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-028 — BR-003

- AC: AC-028. Task: TASK-011, TASK-022, TASK-023, TASK-024, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Local và provider_scheduled không cùng publish; chỉ báo remote-scheduled sau remote ID xác nhận.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-029 — BR-004

- AC: AC-029. Task: TASK-004, TASK-005, TASK-007, TASK-010, TASK-012, TASK-013, TASK-014, TASK-026, TASK-030, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Unknown unread không là 0, partial history có coverage, provider Page/OA không thay personal.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-030 — BR-005

- AC: AC-030. Task: TASK-003, TASK-005, TASK-006, TASK-009, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Crash giữa page/cursor replay an toàn, tombstone đúng account và không xóa vì page thiếu item.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-031 — BR-006

- AC: AC-031. Task: TASK-003, TASK-008, TASK-015, TASK-017, TASK-018, TASK-019, TASK-020, TASK-021, TASK-022, TASK-027, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Stale save bị conflict; sửa project không đổi artifact lịch cũ; grant gắn revision/hash.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-032 — BR-007

- AC: AC-032. Task: TASK-002, TASK-004, TASK-006, TASK-008, TASK-010, TASK-012, TASK-013, TASK-014, TASK-015, TASK-016, TASK-017, TASK-020, TASK-029, TASK-030, TASK-031, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Custom command/resource/account/path đều kiểm ở Rust; worker media không có provider token.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-033 — BR-008

- AC: AC-033. Task: TASK-028, TASK-031, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Sau restore pause scheduler và reconcile dispatching/unknown trước cho phép tiếp tục.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-034 — BR-009

- AC: AC-034. Task: TASK-022, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Mặc định needs_review; catch-up/skip do người dùng chọn với max lateness; timezone DST ambiguous không đoán.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-035 — BR-010

- AC: AC-035. Task: TASK-021, TASK-022, TASK-023, TASK-024, TASK-025, TASK-027, TASK-032.
- Tiền điều kiện: implementation và fixture phù hợp; account test được phép nếu cần provider.
- Thực hiện: dựng happy path và fault/boundary được mô tả trong tiêu chí dưới đây; lưu từng biến thể cùng expected/actual khi chạy.
- Kết quả mong đợi: Partial publication không là success toàn bài; retry target lỗi không đăng lại target đã published.
- Trạng thái: **Not Run**. Evidence: chưa có.

## Kiểm tra chuyên sâu bổ sung

### TST-036 — OpenCut native codec parity

- Requirement: REQ-014, REQ-017. Task: TASK-015, TASK-020.
- Thực hiện: Chạy cùng project trên WebView2 và WKWebView; probe codec APIs, WASM/font loading và export output.
- Kết quả mong đợi: Có output playable đúng audio/text trên từng OS; codec không hỗ trợ trả reason, không treo hoặc bỏ track.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-037 — Export peak memory và UI responsiveness

- Requirement: REQ-017. Task: TASK-020, TASK-032.
- Thực hiện: Export fixture ngắn/dài, đo peak RSS/buffer, đồng thời mở inbox và search.
- Kết quả mong đợi: Lưu số đo thực trên baseline; giới hạn workload rõ, không buffer toàn video không kiểm soát và không block inbox.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-038 — Migration/restore schema compatibility

- Requirement: REQ-022. Task: TASK-003, TASK-028.
- Thực hiện: Backup trong lúc sync, restore bản cũ/mới/corrupt vào staging; mô phỏng job dispatching đã có remote side effect.
- Kết quả mong đợi: Checksum/schema không hợp lệ bị chặn; giữ bản đang dùng; restored jobs pause/reconcile, không gửi lại.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-039 — Timezone DST và đồng hồ hệ thống

- Requirement: REQ-019. Task: TASK-022.
- Thực hiện: Chọn timezone có giờ không tồn tại/trùng khi DST, đổi timezone OS, jump clock/wake sau due.
- Kết quả mong đợi: Yêu cầu lựa chọn giờ ambiguous, giữ intended UTC/timezone, misfire theo policy, không thực thi hai lần.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-040 — SQLite queue và search workload

- Requirement: REQ-009, REQ-010. Task: TASK-003, TASK-010, TASK-032.
- Thực hiện: Chạy fixture 100.000 messages với sync write + inbox page + search; ghi EXPLAIN khi phù hợp và latency.
- Kết quả mong đợi: Giữ correctness/account scope, bounded writer queue, có số đo so với budget; không suy index nhanh chỉ bằng inspection.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-041 — Partial history và E2EE personal chat

- Requirement: REQ-006, REQ-007, REQ-008. Task: TASK-012, TASK-013, TASK-014.
- Thực hiện: Account test có history ngoài coverage/E2EE locked; reconnect và đổi account.
- Kết quả mong đợi: UI coverage/unread unknown đúng, yêu cầu auth/unlock hợp lệ; không tuyên bố đã đọc đầy đủ hoặc lấy data account cũ.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-042 — Updater signing và rollback

- Requirement: REQ-023. Task: TASK-031.
- Thực hiện: Cập nhật gói đúng/sai signature, mất mạng giữa download, schema incompatible và quay lại bản trước.
- Kết quả mong đợi: Không chạy gói sai hoặc partial, giữ bản hoạt động; rollback dữ liệu theo compatibility/backup, không mở DB mới bằng binary cũ.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-043 — Media/process input hostile

- Requirement: REQ-011, REQ-013. Task: TASK-016, TASK-020, TASK-029.
- Thực hiện: File Unicode, symlink escape, path bắt đầu dấu trừ, media hỏng, malicious worker output/filter text.
- Kết quả mong đợi: Allowlist và native resolver chặn traversal/option injection; không thực thi shell tùy ý hoặc lộ filesystem/credential.
- Trạng thái: **Not Run**. Evidence: chưa có.


### TST-044 — REQ-026, REQ-027, REQ-028 (Chat AI Video UI)

- AC: AC-036. Task: TASK-033, TASK-032.
- Tiền điều kiện: desktop UI build sẵn có; provider AI chưa cấu hình để kiểm tra trạng thái an toàn.
- Thực hiện: tạo project; chọn Kể chuyện/Review sản phẩm và thời lượng; nhập brief dưới/ trên 1.000 ký tự; chọn kịch bản, sửa nhân vật/bối cảnh/hoạt động, tải ảnh tham chiếu và chọn storyboard/frame; xem tóm tắt rồi kiểm nút Bắt đầu tạo. Đóng/mở project và mở màn hình editor chính.
- Kết quả mong đợi: Brief >1.000 ký tự xuất hiện dưới dạng tệp; các bước cấu hình nằm trong Chat AI bên phải; preview giữa màn hình và timeline bên dưới; editor giữ Media/preview/thuộc tính/timeline; không có response/storyboard/video giả khi provider chưa cấu hình.
- Trạng thái: **Not Run**. Evidence: chưa có testcase acceptance chạy.

### TST-045 — REQ-026 (AI planning và duyệt storyboard)

- AC: AC-037. Task: TASK-034, TASK-032.
- Tiền điều kiện: provider/model planning được xác minh và test fixture hoặc account được phép.
- Thực hiện: gửi script với loại video/thời lượng đã chọn; kiểm response hợp lệ, thiếu trường, Unicode, timeout; sửa project revision trong lúc request; thử bắt đầu generation trước/sau khi duyệt storyboard.
- Kết quả mong đợi: Storyboard có nhân vật, bối cảnh, hoạt động và shot có thể sửa; script gốc không bị ghi đè; media generation bị chặn cho đến khi người dùng duyệt.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-046 — REQ-027 (Batch generation)

- AC: AC-038. Task: TASK-035, TASK-032.
- Tiền điều kiện: provider/model/cost/data gate đã được chốt; dùng test account được phép hoặc contract fixture có nhãn.
- Thực hiện: batch nhiều scene/variant; mô phỏng success, failure, timeout/unknown, cancel, invalid media và retry item; kiểm provider/model, chi phí đã xác minh, status sau restart.
- Kết quả mong đợi: trạng thái độc lập theo item; retry không dispatch lại item thành công hoặc item unknown chưa reconcile; partial batch giữ output hợp lệ; không đoán giá.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-047 — REQ-028 (Khôi phục project AI)

- AC: AC-039. Task: TASK-035, TASK-032.
- Tiền điều kiện: project draft có script/storyboard/reference và generation jobs test.
- Thực hiện: lưu project, đóng/mở lại app; mô phỏng mất mạng/restart giữa các trạng thái queued/running/unknown/completed; thay đổi script sau khi có job.
- Kết quả mong đợi: khôi phục đúng revision, asset refs và trạng thái từng item; job unknown không thành completed và không auto retry; output cũ không ghi đè project revision mới.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-048 — REQ-029 (OpenCut auto-assembly)

- AC: AC-040. Task: TASK-036, TASK-032.
- Tiền điều kiện: TASK-015 native spike và EditorAdapter đã đạt trên OS hỗ trợ; có clip asset fixture được duyệt.
- Thực hiện: tạo draft nhiều scene có clip thành công/lỗi/chưa xong; đổi thứ tự, save/reopen, export revision; xác nhận publisher không được gọi.
- Kết quả mong đợi: chỉ clip được duyệt đi vào timeline draft theo thứ tự; scene thiếu không bị bỏ im lặng; project save/reopen giữ refs/revision; export artifact được kiểm trước ready; không auto-publish.
- Trạng thái: **Not Run**. Evidence: chưa có.

### TST-049 — REQ-030, BR-007 (EverAI voice-over)

- AC: AC-041. Task: TASK-037, TASK-032.
- Tiền điều kiện: EverAI API/voice ID `vi_female_thuytien_mn`, giá/credit, data terms và credential path được xác minh; dùng mock nếu chưa được phép tạo request tính phí.
- Thực hiện: từ script đã chọn nghe sample cục bộ và phân biệt nhãn sample; mock success, invalid voice, auth failure, rate limit, timeout, response không phải audio và retry unknown; kiểm cost/data confirmation trước dispatch, credential/log boundary, asset save. Live request chỉ khi user cấu hình key và chấp thuận dữ liệu/chi phí cụ thể.
- Kết quả mong đợi: không request trước consent; secret không xuất hiện frontend/log; chỉ response audio thật đã validate được gắn nhãn generated; sample không thay thế lỗi API; lỗi/unknown không báo thành công hoặc retry billable mù.
- Trạng thái: **Not Run**. Evidence: chưa có.
