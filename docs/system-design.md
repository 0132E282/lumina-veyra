---
title: Bản đồ thiết kế hệ thống
description: Điểm đọc thiết kế desktop, data/IPC, integrations, editor OpenCut và UX; tài liệu chi tiết nằm ở system và design.
tags: [architecture, system-design, desktop]
---

# Bản đồ thiết kế hệ thống

Thiết kế **đề xuất**, chưa phải hệ thống đã triển khai. Tài liệu chi tiết đặt trong `system/` và `design/`; không tạo bản `ARCHITECTURE.md`/`DESIGN.md` cấp gốc trùng nội dung hoặc ghi đè hướng dẫn dùng chung ngoài dự án.

- [HLD, ADR, trust boundary, NFR, lifecycle và release](../system/architecture.md).
- [Entities, ERD, query/index ứng viên, IPC và state machines](../system/data-and-contracts.md).
- [Ma trận provider, personal/business scope và release gates](../system/integrations.md).
- [OpenCut source pin, editor contract, import/preview/export](../system/video-pipeline.md).
- [Navigation, 17 màn hình, wireframe, tokens và accessibility](../design/ux-ui.md).
- [Yêu cầu đã xác nhận](requirement-analysis.md), [đánh giá source](reference-assessment.md).
- [Plan chuẩn gồm task/dependency/AC/test](plans/lumina-veyra-full-system-20261212.json), [testcases Not Run](repo/acceptance-testcases.md).

Các quyết định nền tảng đã xác nhận: Rust + React TS + SQLite, Windows/macOS, local-first và editor dựa source OpenCut. Tauri, thứ tự provider và chiến lược tách classic là đề xuất kỹ thuật có gate. Không coi roadmap upstream, code tồn tại hoặc ảnh demo là evidence connector thực tế đã chạy.
