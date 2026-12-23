---
title: Đánh giá source tham chiếu
description: Snapshot và giới hạn kế thừa OpenClaw Personal, OpenCut rewrite và OpenCut classic.
tags: [reference, evidence, openclaw, opencut, licensing]
---

# Đánh giá source tham chiếu

Đã đọc source qua GitHub/raw/API ngày **2026-12-12**, không chạy build/test upstream. Các snapshot cục bộ chỉ là bằng chứng nghiên cứu trong `.agents/storage/system-plan/`, không phải source sản phẩm được nhập vào dự án.

## Snapshot

| Repo | Commit đã khảo sát | Vai trò |
|---|---|---|
| [openclaw-personal](https://github.com/0132E282/openclaw-personal) | `66e63dd4d0005a0382491d39535fc1b631f369ba` | Giao tiếp/email/chat, mô hình adapter host và Rust core |
| [OpenCut](https://github.com/opencut-app/opencut) | `e668010778568641babef2cc40be4703ae6916d6` | Upstream editor người dùng chọn; rewrite hiện tại |
| [opencut-classic](https://github.com/opencut-app/opencut-classic) | `cf5e79e919144200294fb9fed22a222592a0aeea` | Phiên bản trước, được upstream dẫn tới để dùng hiện nay |

## OpenClaw Personal: source mới hơn tài liệu

[README](https://github.com/0132E282/openclaw-personal/blob/66e63dd4d0005a0382491d39535fc1b631f369ba/README.md) mô tả launcher và status. Source snapshot đã có nhiều phần vượt mô tả này; không thể dùng README làm bằng chứng rằng các phần đó chưa tồn tại.

| Bằng chứng source | Kết luận khảo sát | Cách dùng trong Veyra |
|---|---|---|
| `src/ui/email/*`, `src/ui/chat/*`, `src/ui/pages.tsx` | Có UI email/chat, chọn tài khoản, compose và trạng thái | Kế thừa luồng có ích; thay adapter host bằng IPC desktop |
| `core/src/gmail/*`, `core/src/rpc.rs`, `core/src/main.rs` | Có Rust core, Gmail, RPC loopback và lifecycle tiến trình | Tham khảo domain/contract; không giữ HTTP nội bộ bắt buộc |
| `core/src/messenger/chat*.rs` | Có đọc/gửi qua browser session | Chỉ đưa vào connector thử nghiệm sau test thật và cách ly |
| `src/connectors/backend/zalo/service.ts` | Zalo còn dựa CLI/hook OpenClaw; lịch sử cục bộ không đồng nghĩa toàn lịch sử tài khoản | Bridge tùy chọn; xác minh giới hạn lịch sử trong UI |
| `core/src/sqlite_store.rs` | Secret store ghi giá trị text vào SQLite; quyền file không phải mã hóa | Thay kho bí mật bằng OS vault; không sao chép cơ chế này nguyên trạng |
| `core/src/lib.rs` tham chiếu `mod secrets`; tree khảo sát không có `core/src/secrets.rs` hoặc `core/src/secrets/mod.rs` | Có dấu hiệu snapshot không đủ để build | Gate kiểm chứng source; chưa kết luận qua compiler vì chưa chạy |
| `core/Cargo.toml` | `license = UNLICENSED` | Làm rõ quyền tái sử dụng trước khi copy code; công khai trên GitHub chưa đủ |

Ảnh UI upstream đã xem: `docs/design/live-hop-thu.png`; đây là ảnh màn hình chưa kết nối Gmail, không phải bằng chứng đồng bộ tài khoản thật. Các số test trong tài liệu upstream là tuyên bố upstream, không phải kết quả chạy trong phiên này.

## OpenCut: không nhầm rewrite với editor hoàn thiện

[README tại snapshot](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/README.md) xác nhận đang rewrite và dẫn sang classic. Không coi Editor API/MCP/headless trong roadmap là API đã sẵn sàng.

- `Cargo.toml`: workspace có `apps/desktop`; phần `crates/*` còn comment.
- `apps/desktop/Cargo.toml`: desktop dùng GPUI. [README desktop](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/apps/desktop/README.md) đánh dấu rất sớm.
- `apps/desktop/src/panels/timeline.rs`: panel hiển thị chữ “Timeline”, chưa chứng minh editing engine.
- `apps/web/package.json`: React TS nhưng không chứng minh có editor nhúng hoàn chỉnh.
- Classic tree có `apps/web/src/timeline/timeline-store.ts`, `services/renderer/scene-exporter.ts`, `rendering/`, `export/` và editor UI. Cần đọc dependency graph và chạy spike trước khi tách module.

## Quyết định kế thừa

1. Veyra giữ React TS cho UI và Rust cho nghiệp vụ desktop; không chuyển toàn app sang GPUI chỉ để bám upstream rewrite.
2. Tích hợp OpenCut qua `EditorAdapter`: ưu tiên khảo sát/tách editor classic ở commit pin; giữ ghi nhận nguồn và những patch riêng. Classic là source thuộc dòng OpenCut được upstream dẫn chiếu, không phải editor thay thế tùy tiện.
3. Rewrite vẫn là nguồn theo dõi; chỉ thay adapter khi API/engine đạt các hợp đồng và test tương đương.
4. Preview/export hiện có của OpenCut được thử trước. FFmpeg native là phương án worker xuất/proxy đề xuất nếu cần; chưa cam kết tương thích timeline bằng chuyển đổi đơn giản.
5. Spike bắt buộc chứng minh import → hai clip + text + âm thanh → lưu/mở lại → export trên Windows và macOS. Nếu thất bại, ghi blocker và đánh giá lại adapter; không âm thầm đổi nền tảng editor.

## License và dependency

[OpenCut LICENSE](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/LICENSE) là MIT và có điều kiện giữ thông báo bản quyền/license. Cần kiểm tra riêng classic tại commit pin và từng dependency/asset khi vendoring. Không suy ra logo, font, nhạc hoặc codec đều cùng giấy phép.

[FFmpeg](https://ffmpeg.org/legal.html) có nghĩa vụ phụ thuộc cấu hình build/thư viện đi kèm. Chốt binary, cấu hình build và notice trước khi phân phối. Đây là gate phân phối kỹ thuật, chưa phải kết luận pháp lý về một gói binary chưa được chọn.

Với OpenClaw Personal, bản thiết kế có thể tham khảo hành vi và hợp đồng; task nhập code bị chặn đến khi quyền sử dụng được làm rõ. Không có việc clone/vendoring source sản phẩm trong lượt thiết kế này.
