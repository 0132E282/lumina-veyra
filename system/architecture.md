# Kiến trúc hệ thống Lumina Veyra

**Đề xuất v1 — 2026-12-12.** Chưa triển khai và chưa benchmark. Yêu cầu chuẩn: [phân tích yêu cầu](../docs/requirement-analysis.md), [plan](../docs/plans/lumina-veyra-full-system-20261212.json). Source tham chiếu đã khảo sát: [đánh giá](../docs/reference-assessment.md).

## 1. Phạm vi và nguyên tắc

Ứng dụng desktop một người dùng: giao tiếp cá nhân, media/editor OpenCut, soạn nội dung và đăng theo lịch. Dữ liệu chính nằm trên một máy Windows/macOS. Loại thiết kế: desktop + integration + media processing; không thiết kế SaaS, Kubernetes, broker hoặc database server vì chưa có yêu cầu.

Phân tách ba trạng thái: năng lực nhà cung cấp có thể hỗ trợ, connector đã triển khai, tài khoản hiện đã được cấp quyền. UI chỉ bật tác vụ khi cả ba đáp ứng.

Nguồn chuẩn của email/chat và bài đã đăng là nền tảng từ xa; SQLite là cache có giới hạn đồng bộ. Nháp, project video, lịch và cấu hình cục bộ do Veyra làm chủ. Media gốc, proxy và render quản lý trong filesystem; không lưu video lớn trong DB.

## 2. HLD đề xuất

```mermaid
flowchart TB
    UI[React TS desktop UI] --> IPC[Tauri IPC commands]
    IPC --> CORE[Rust application core]
UI --> AIWINDOW[Dedicated ai-chat Tauri webview<br/>existing AIWorkspace]
    AIWINDOW --> SHELL[Scoped Tauri shell capability<br/>start service + private bootstrap]
    SHELL --> CLI[Lumina CLI service<br/>authenticated loopback HTTP]
    CLI --> AICORE[CLI-owned AI, provider and keyring backend]
    CORE --> REG[Connector registry]
    CORE --> STORE[(SQLite local)]
    CORE --> VAULT[OS secret vault]
    CORE --> FILES[Managed media files]
    CORE --> JOBS[Persistent job scheduler]
    UI --> EDIT[OpenCut editor adapter]
    EDIT --> IPC
    JOBS --> WORK[Media worker process]
    WORK --> FILES
    REG --> API[Provider APIs]
    REG --> LAB[Optional personal connector process]
    LAB --> WEB[Dedicated provider session]
    CORE -. optional .-> BRIDGE[OpenClaw bridge]
```

Sơ đồ biểu diễn thiết kế mục tiêu, không phải module đang tồn tại trong workspace.

| Thành phần | Trách nhiệm | Không sở hữu |
|---|---|---|
| React shell | Navigation, forms, danh sách, editor chrome, trạng thái và accessibility | Token, SQL, thực thi process, quyết định quyền gửi |
| Tauri host | Cửa sổ, native dialogs, tray, OS integration, IPC boundary | Nghiệp vụ provider |
| Rust core | Validation, account scope, capability, services, transactions, policy | DOM scraping của UI |
| Connector registry | Giao diện chung và ánh xạ capability theo tài khoản | Ép mọi provider có cùng tính năng |
| SQLite repository | Local models, cursors, drafts, jobs, audit | Secret thô, file media lớn |
| OS vault | OAuth token, session material cần lưu, API credential | Nội dung hội thoại |
| Scheduler | Claim lease, thứ tự phụ thuộc, retry, reconcile, cancellation | Giả định remote exactly-once |
| Media worker | Probe, proxy, thumbnail, export; giới hạn tài nguyên | Token tài khoản mạng xã hội |
| Editor adapter | OpenCut state/command mapping, preview và project serialization | Gửi bài hoặc đọc hộp thư |
| Personal connector process | Phiên browser/protocol thử nghiệm riêng từng tài khoản | Truy cập tùy ý DB và filesystem chính |

## 3. Quyết định kiến trúc

### ADR-001: Tauri host + Rust core + React TS

Đề xuất Tauri 2 vì giữ UI React và core Rust. Electron giữ khả năng UI web nhưng thêm runtime/bridge; GPUI hợp source desktop rewrite OpenCut nhưng thay UI React đã yêu cầu. Chốt Tauri sau spike native codec và IPC Windows/macOS. Không khẳng định webview hai OS có codec giống nhau.

Tauri cung cấp capability nhưng không tự làm nghiệp vụ an toàn. App phải khai báo giới hạn cho custom commands, kiểm tra resource/account ở Rust và chặn remote content truy cập native APIs. [Tauri capabilities](https://v2.tauri.app/security/capabilities/).

### ADR-002: Modular monolith và worker có lý do rõ

Rust core một process, SQLite một writer điều phối. Media nặng chạy process riêng để không treo hộp thư. Connector cá nhân không chính thức chạy riêng để cô lập crash/session; process riêng không tự đồng nghĩa sandbox, phải giới hạn protocol và quyền OS thực tế. Chưa cần microservices.

### ADR-003: Local-first và lịch đăng

Chạy nền qua tray vẫn cần OS và app sống; không đảm bảo thực thi khi máy ngủ/tắt. Mỗi target chọn một `execution_mode`: `local`, `provider_scheduled`, hoặc tương lai `remote_worker`. Chỉ một bên được quyền thực thi; không cùng lúc đăng local và remote.

Với provider scheduling: phải submit thành công và lưu remote schedule ID trước khi thông báo lịch có thể chạy lúc máy tắt. Nếu chưa submit, UI vẫn báo phụ thuộc máy. Remote worker không dựng trong MVP; cần thiết kế bổ sung về secret, dữ liệu ra khỏi máy và chi phí trước khi bật.

### ADR-004: OpenCut qua adapter

Source OpenCut do người dùng chọn là nguồn editor. Không nhúng nguyên website upstream có quyền IPC; không buộc rewrite GPUI vào webview. Tách module phù hợp của classic sau spike và pin commit; [pipeline video](video-pipeline.md) quy định hợp đồng. Không coi roadmap Rust engine của OpenCut là dependency đã phát hành.

### ADR-005: SQLite và files

Một DB local + một writer để giảm tranh chấp. Reader ngắn, không giữ transaction qua network/render. WAL cho phép đọc/ghi đồng thời nhưng chỉ có một writer; DB không đặt trên network share. [SQLite WAL](https://sqlite.org/wal.html). Giới hạn queue và checkpoint phải đo trên workload thật.

Driver đề xuất `rusqlite` vì gần source tham chiếu; worker DB chuyên dụng để lệnh blocking không giữ runtime async. Chỉ chốt version khi bootstrap; không sao chép các version upstream chưa kiểm chứng môi trường.

### ADR-006: CLI sidecar cho chat AI desktop

Mục AI mở hoặc focus cửa sổ Tauri `ai-chat`, chỉ render AIWorkspace, không render navigation chính. Browser vẫn dùng route AI inline. Cửa sổ desktop tự khởi chạy `lumina serve-http` qua Tauri sidecar, nhận port/token một lần qua stdout của process cha-con, rồi gọi `/v1/dispatch` trên HTTP loopback. CLI sở hữu backend provider/keyring/MCP của lát cắt này; secret được lưu trong OS keyring, không ghi vào log. CLI chỉ bind `127.0.0.1` trên cổng động. Mọi request API kiểm bearer token và Origin chính xác; không ghi token vào đĩa hoặc log.

Phạm vi bridge hiện chuyển provider detection, model lookup, chat jobs, provider login, secret management, process/resource monitor, system overview, project/store/blob/state và storage location sang CLI HTTP API. Native folder picker vẫn ở Tauri. Inbox, mail, publishing, media, cleanup và các Tauri command khác vẫn còn đường cũ và phải chuyển theo từng vertical slice; chưa được coi là đã migrate. Tauri bundle `binaries/lumina-<target-triple>`; capability chỉ cho phép spawn đúng sidecar với subcommand `serve` (JSONL compatibility) hoặc `serve-http`. HTTP envelope có schema version, command allowlist và DTO từ chối field không xác định.

MCP tìm sản phẩm là dịch vụ do CLI của app quản lý, không cấu hình theo provider/model. Dịch vụ chạy Playwright MCP với một hồ sơ bền riêng cho mỗi sàn. Người dùng đăng nhập trong cửa sổ hồ sơ đó; CLI chỉ đọc response body của request thuộc miền sàn đã cho phép và trả về các trường sản phẩm đã chuẩn hóa. Không trả header, cookie hoặc response body thô.

`desktop/` và `cli/` là hai package source độc lập trong cùng parent Git repository. Domain crates của desktop nằm dưới `desktop/crates/`; CLI tự sở hữu backend AI/provider/keyring và không có Cargo path dependency tới desktop. Root pnpm scripts chỉ điều phối build/package. Lệnh terminal `lumina chat` là entrypoint tương tác riêng. `lumina serve` là backend JSONL được desktop dùng; giao thức `app_ping` được giữ để tương thích.

## 4. Luồng chính

### Kết nối và đồng bộ email

1. Người dùng chọn provider; Rust khởi tạo OAuth qua browser hệ thống với state, PKCE khi provider hỗ trợ và redirect phù hợp loại client.
2. Rust nhận code, kiểm state/redirect/session hạn; token vào OS vault, DB lưu `secret_ref` và metadata.
3. Backfill có giới hạn, lưu phạm vi lịch sử đã tải. Cursor theo provider/account/folder.
4. Một page thay đổi và cursor của page được commit atomically; mất process thì replay page không tạo duplicate.
5. Emit event invalidation; UI query lại trang liên quan. Event bị mất không làm DB mất dữ liệu.

### Trả lời hội thoại

Nháp gắn tài khoản + hội thoại + phiên bản. Nút gửi tạo outbox operation; backend kiểm capability, account ownership, nội dung, attachment và confirmation revision. Khi thành công lưu remote ID. Khi timeout sau dispatch chuyển `unknown`, reconcile trước retry; không hứa chống trùng hoàn toàn khi provider không có idempotency/query hỗ trợ.

### Video → bài đăng

Project revision → render request bất biến → media worker → kiểm file thành công → render artifact hash → post target snapshot → lịch đã duyệt → job publish từng target → remote processing → remote ID/URL. Không gửi project đang chỉnh sửa trực tiếp ra provider.

### Khởi động lại

Giữ single-instance hoặc khóa scheduler trên DB. Kiểm schema và vault; phục hồi lease hết hạn. Job read/probe có thể retry; job có side effect đã dispatch phải reconcile. Mở DB cũ bằng binary cũ bị chặn nếu schema không tương thích. Tray close và Quit phải được phân biệt rõ trong UI.

## 5. Cấu trúc source hiện tại

```text
desktop/src/             React UI, shell, routes và features
desktop/src-tauri/       Tauri host, capabilities, Rust services và packaging
desktop/workers/         worker process và connector boundary
cli/src/main.rs          Lumina terminal REPL + JSONL sidecar
cli/Cargo.toml           CLI package độc lập, không phụ thuộc source desktop
desktop/crates/          store và domain crates của desktop
tests/                   integration, fixtures và native checks
```

Mục AI mở hoặc focus cửa sổ native `ai-chat` chạy AIWorkspace riêng. Web mode
giữ trang AI inline. Cửa sổ desktop chat khởi chạy Lumina CLI sidecar qua
capability shell có scope; JSONL đi qua stdin/stdout.

## 6. Đề xuất cấu trúc triển khai

Các đường dẫn dưới đây **chưa tồn tại**, sẽ tạo khi triển khai; không mô tả chúng là source hiện hữu.

```text
apps/desktop/
  src/app/             shell, routes, navigation
  src/features/        inbox, accounts, contacts
                       media, editor, publishing
                       automations, settings
  src/shared/          UI, typed IPC, query helpers
  src-tauri/           host, capabilities, packaging
desktop/crates/core/        domain và application services
desktop/crates/store/       SQLite, migrations, repository
desktop/crates/connectors/  official connectors, registry
desktop/crates/media/       media orchestration, render plan
workers/media/         process entry và protocol
workers/personal/      experimental connector boundary
packages/contracts/   generated TS DTO và schemas
packages/editor-adapter/ OpenCut integration
third_party/opencut/   pinned subset + notices (sau gate)
tests/                integration, fixtures, native checks
```

UI state: form/selection cục bộ, Rust là nguồn persisted state, cache query chỉ phản ánh DTO. Không lưu cùng unread/status trong nhiều global store. Timeline dùng state riêng phía editor, chỉ autosave transaction/revision qua adapter; không gửi IPC mỗi frame.

## 6. Mục tiêu phi chức năng cần đo

Đây là **ngân sách đề xuất để nghiệm thu**, chưa phải kết quả hoặc cam kết upstream. Baseline thử: máy 4-core, RAM 16 GB, SSD; Windows x64, macOS Apple Silicon; macOS Intel phải có lane kiểm riêng trước khi công bố hỗ trợ.

| Mục tiêu | Điều kiện đo | Ngưỡng đề xuất |
|---|---|---|
| Danh sách hội thoại local | 100.000 messages, page 50, warm DB | p95 query + DTO dưới 300 ms |
| Tìm kiếm | 100.000 plain-text messages, corpus Việt/Anh | p95 dưới 700 ms, không đo gồm network |
| Khởi động tới shell | Không chạy render/backfill blocking | dưới 3 giây trên baseline |
| Preview editor | Proxy 720p, project mẫu 3 track | mục tiêu 24 fps; phải đo dropped frames |
| Phản hồi khi export | Một export, hộp thư vẫn sử dụng | UI không bị block bởi render/DB writer |
| Scheduler local | App awake, đủ quyền/mạng, không rate-limit | bắt đầu job trong 30 giây sau due time |
| Autosave | Có thay đổi timeline đã idle | mục tiêu lưu trong 2 giây; dirty báo rõ khi lỗi |
| Backup | Máy hoạt động, đích backup khả dụng | RPO mục tiêu 24h, RTO mục tiêu 30 phút với corpus mẫu |

Không có SLA 24/7 cho desktop. Dung lượng DB/media quota do người dùng cấu hình; cảnh báo thiếu đĩa và cấm bắt đầu render không đủ dung lượng dự kiến. Render duration không hứa realtime.

## 7. Bảo mật và riêng tư

- UI không nhận token/cookie/session export. Secret chỉ backend và worker được cấp tối thiểu sử dụng; không ghi vào log, trace, prompt hoặc backup mặc định.
- Nội dung email sanitize; remote image tắt mặc định; link mở browser ngoài. HTML email không có cùng origin/quyền với shell.
- Browser connector dùng profile riêng theo account, không lấy profile browser chính; debug port không lộ ra LAN. Credential đầu vào không phản chiếu trong lỗi.
- Media import không mở URL tùy ý hoặc chạy file; normalize path, chặn traversal/symlink escape tại native boundary. Worker không nhận raw shell/filter script từ UI.
- Capabilities và app lock được kiểm ở Rust; khóa app không tự mã hóa DB. Rõ ràng rằng MVP nội dung trên đĩa dựa bảo vệ OS, chưa có SQLCipher.
- Khóa app: khóa UI, ẩn notification preview; không tự hủy lịch đã duyệt. Có lựa chọn “Tạm dừng mọi gửi/đăng” riêng. Mất vault thì task cần credential chờ mở khóa.
- Chẩn đoán opt-in; redact body, địa chỉ, cookie và token. Audit action/resource/outcome, không body.

## 8. Reliability và vận hành

Retry có giới hạn, exponential backoff + jitter, tôn trọng Retry-After. 401 refresh có khóa theo account; refresh thất bại chuyển cần đăng nhập. 403/quyền thiếu không retry vô hạn. 429 giữ budget theo provider/account. Circuit breaker cho connector lỗi kéo dài.

Metrics local: queue depth, lease age, last sync, cursor reset, duplicate suppressed, unknown remote result, render failure, disk budget. Hiển thị chẩn đoán dễ hiểu thay vì raw error hoặc secret. Nội dung remote lâu không sync có nhãn stale.

Runbook: tài khoản hết hạn → pause writes, reconnect; job không rõ kết quả → reconcile/manual check; nguồn media mất → relink, không tự tìm file theo tên; disk full → pause writers/render, bảo toàn nháp; update lỗi → mở bản trước chỉ khi schema tương thích, nếu không restore snapshot.

Backup DB bằng snapshot nhất quán, manifest media tham chiếu và checksum. Không chỉ copy file `.db` đang dùng WAL. Restore vào thư mục mới, kiểm schema/checksum, khóa scheduler; mọi side effect từ backup bị pause đến khi đối soát remote. [SQLite Backup API](https://sqlite.org/backup.html).

## 9. Phát hành và mở rộng

CI dự kiến lint/typecheck, Rust check/lint/test, contract/integration, fixture export, build Windows/macOS; native OAuth/vault/notification/webview phải có kiểm tra trên từng OS thật. Không coi browser test thay thế native app test. Binary và updater ký; migration backup trước, schema compatibility được ghi trong release metadata. Không deploy trong giai đoạn tài liệu.

Mở rộng theo bằng chứng: tách worker remote nếu cần chạy lúc máy tắt; thêm mã hóa nội dung nếu threat model yêu cầu; thay editor backend khi OpenCut API mới đạt test; thêm DB server chỉ khi có multi-device/multi-user được yêu cầu.

## 10. Handoff

Các hợp đồng chi tiết ở [dữ liệu/IPC](data-and-contracts.md), [integrations](integrations.md), [video](video-pipeline.md), [UI](../design/ux-ui.md). Task và dependency duy nhất ở plan JSON. Gate cần hoàn thành trước khi quảng cáo: OpenCut compatibility, quyền tái sử dụng OpenClaw source, connector tài khoản thật, credential vault và packaging đa OS.
