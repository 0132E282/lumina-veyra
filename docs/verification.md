---
title: Kiểm tra UI AI Video và bộ đặc tả
description: Build evidence của desktop UI đầu tiên, kiểm tra tài liệu và giới hạn provider/native runtime chưa được xác minh.
tags: [verification, ai-video, desktop, evidence]
---

# Kiểm tra UI AI Video và tài liệu

Ngày: **2026-12-12**. Đối tượng kiểm tra là build React/Vite của UI AI Video và bộ thiết kế/plan; chưa xác minh native runtime trên Windows/macOS.

## Evidence đã thu thập

- Khảo sát workspace: không có manifest/source sản phẩm hay `.git` ban đầu; sau đó đã tạo UI shell tại `apps/desktop/`.
- Đọc GitHub/raw/API tree của OpenClaw Personal, OpenCut rewrite và classic; commit pin ở [đánh giá source](reference-assessment.md).
- Đã xem ảnh upstream `live-hop-thu.png`; ảnh thể hiện trạng thái chưa kết nối Gmail. Không có screenshot app Veyra vì browser connector yêu cầu approval nhưng policy môi trường đặt approval là `never`.
- Đọc tài liệu chính thức Tauri, SQLite, Gmail/Graph, Meta, TikTok và FFmpeg; links tại từng quyết định tương ứng.
- `npm install --no-audit --no-fund` đã thêm dependencies và tạo lockfile; npm đồng thời in cảnh báo audit `ENOLOCK` do thiếu lockfile tại thời điểm audit.
- `npm run build` trong `apps/desktop/` thành công: TypeScript build và Vite production bundle.
- Vite dev server khởi động trên `127.0.0.1:5173`; shell đã được dừng sau lần thử mở UI.
- Không clone/build/test upstream, không dùng credential, không chạy migration hoặc provider write.

## Kiểm tra tĩnh và build

Kết quả chạy checker thực tế được lưu trong `.agents/storage/system-plan/document-validation.json`. Chỉ ghi hoàn thành khi checker không có lỗi. Checker kiểm JSON/schema fields, ID/traceability/test references, dependency DAG và thứ tự, đường dẫn trong catalog, local Markdown links, newline/whitespace và tính trung thực của path triển khai đề xuất.

`git status` không chạy được vì thư mục không phải Git repository. `npm run build` là kiểm tra duy nhất đã chạy cho app; chưa có screenshot, native Tauri build, formatter/linter riêng hoặc testcase UI được thực thi. Kiểm whitespace/newline được thực hiện trực tiếp trên tài liệu đã tạo.

## Giới hạn

- **43 ca nghiệm thu** trong repo vẫn `Not Run`; chưa chạy testcase giao diện hoặc build native Tauri.
- UI prototype dùng IndexedDB cục bộ; chưa dùng SQLite/Rust persistence của kiến trúc đích.
- Chat AI và generation hiện bị khóa cho tới khi người dùng chọn provider; chưa tạo storyboard/video thật.
- Không có benchmark RAM, codec, export fidelity, search latency hoặc account integration trong phiên này.
- OpenCut spike và từng connector thật vẫn là gate triển khai. Đọc source không thay thế runtime validation.
- Plan tổng thể chưa hoàn tất; UI AI Video là lát cắt đầu tiên, các task generation/OpenCut/publishing vẫn chờ gate.
- Chưa chốt khóa mã hóa toàn DB/media, remote worker hay dịch vụ hosting có chi phí; không dựng các thành phần đó.

## Bổ sung xác minh Chat AI và voice-over scaffold

Ngày: **2026-12-12**. Phần dưới là kiểm tra bổ sung sau khi hoàn thiện UI chat; không thay thế native acceptance hoặc các testcase trong repo.

- `npm run build` trong `apps/desktop/` và `cargo check` trong `apps/desktop/src-tauri/` được báo thành công trong phiên triển khai UI/TTS.
- Browser smoke xác nhận brief 1.001 ký tự xuất hiện dưới dạng tệp đính kèm `yeu-cau-video.txt`.
- Sample EverAI được phục vụ dưới MIME `audio/mpeg` với HTTP 200; đây là audio mẫu cục bộ, không phải output TTS đã tạo.
- Screenshot sau thay đổi: `.agents/storage/ai-video-chat-workflow/after.png`.
- Chưa chạy app native Tauri trên Windows/macOS; chưa gọi EverAI thật do chưa có API key và chưa xác minh voice ID/giá; chưa có AI script/storyboard/video thật.
- TST-044..049 đều **Not Run**; smoke/build evidence không được dùng để đánh testcase nghiệm thu toàn bộ.

## Bổ sung: kiểm tra tự động trong phiên triển khai (macOS, không native, không provider thật)

Chạy bằng `scripts/ci.sh` (CARGO_OFFLINE=1): typecheck + build frontend; `node --test` (sanitizer, SRT); `cargo test` cho `apps/desktop/src-tauri`, `crates/{store,core,connectors,media}` và stub Messenger; tất cả pass. Đây là unit/contract-mock với DB tạm/in-memory và publisher/provider giả. Không có: native Tauri launch, Windows, ký/updater, tài khoản/provider thật, OpenCut spike, render thật. Ma trận nghiệm thu: `tests/native/release-matrix.md` (mọi dòng Not Run).
