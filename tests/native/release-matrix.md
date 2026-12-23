# Release matrix (TASK-032) — evidence template

Nothing here has been executed natively. A row may become Pass only with runtime evidence on the stated
OS/account (version, OS/arch, fixture, expected/actual, redacted capture). Unit/contract-mock tests in
`crates/*`, `tests/*` are tracked in their task evidence but are NOT native acceptance and never turn a row to Pass.

Platforms: Windows x64 — Not Run. macOS Apple Silicon — Not Run. macOS Intel — no lane, not advertised.

| AC | Tests | Criterion (truncated) | Owning tasks (status) | Native/real result |
|---|---|---|---|---|
| AC-001 | TST-001 | Bản native cài/mở/thoát trên Windows x64 và macOS Apple Silicon; UI React gọi Rust và persisted state dùng SQLite local; Intel chỉ quảng cáo | TASK-001:IN_PROGRESS, TASK-002:IN_PROGRESS, TASK-003:DONE, TASK-032:TODO | Not Run |
| AC-002 | TST-002 | Hai account cùng provider không lẫn data; mỗi action phản ánh capability implementation + grant thực tế; session tồn tại không tự coi là con | TASK-004:IN_PROGRESS, TASK-005:DONE, TASK-032:TODO | Not Run |
| AC-003 | TST-003 | Tài khoản Gmail test thật hoàn thành OAuth, initial/incremental sync, đọc/reply/attachment và xử lý scope thiếu; không gửi tin ngoài kịch bả | TASK-006:IN_PROGRESS, TASK-008:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-004 | TST-004 | Outlook test thật đồng bộ hai folder với cursor riêng, update/delete/move và reconnect không trùng hay mất dữ liệu đã xác nhận. | TASK-009:TODO, TASK-032:TODO | Not Run |
| AC-005 | TST-005 | Inbox page 50 lọc theo account/kênh, chọn hội thoại không lẫn account; unread unknown khác 0; nguồn chưa connector không tạo tin/số đếm giả. | TASK-007:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-006 | TST-006 | Messenger personal đọc/gửi trong account test được phép, mô tả coverage/E2EE/session expiry và pass account isolation; fallback launcher khô | TASK-012:BLOCKED, TASK-032:TODO | Not Run |
| AC-007 | TST-007 | Zalo personal đọc/gửi trong account test được phép; coverage history, reconnect và multi-account có evidence; không dùng OA thay personal. | TASK-013:BLOCKED, TASK-032:TODO | Not Run |
| AC-008 | TST-008 | WhatsApp personal auth/read/send/logout được kiểm chứng với account test được phép; không dùng Business Platform thay personal; dependency/l | TASK-014:BLOCKED, TASK-032:TODO | Not Run |
| AC-009 | TST-009 | Tìm kiếm corpus Việt/Anh và filter account đúng; link danh bạ chỉ khi người dùng chọn; không tự merge theo tên/avatar; không index bí mật. | TASK-010:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-010 | TST-010 | Replay sync page sau crash không nhân đôi; cursor cùng transaction dữ liệu; offline vẫn đọc cache/soạn draft; stale và pending rõ ràng. | TASK-003:DONE, TASK-005:DONE, TASK-006:IN_PROGRESS, TASK-008:IN_PROGRESS, TASK-009:TODO, TASK-032:TODO | Not Run |
| AC-011 | TST-011 | Frontend/DB content/log/diagnostic không lộ token; custom IPC kiểm resource scope; HTML/remote image/native command và path traversal có neg | TASK-002:IN_PROGRESS, TASK-004:IN_PROGRESS, TASK-008:IN_PROGRESS, TASK-029:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-012 | TST-012 | Tray close khác Quit; thông báo native theo setting/mute/lock; không có lời hứa job tiếp tục sau Quit khi không daemon. | TASK-011:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-013 | TST-013 | Import video/ảnh/audio hợp lệ thành asset quản lý, proxy metadata có state; media thiếu có relink kiểm identity; delete không xóa file nguồn | TASK-016:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-014 | TST-014 | Pin source OpenCut, notices và patch manifest; adapter có capability và document version; import/edit/save/reopen/export spike pass native h | TASK-015:BLOCKED, TASK-017:BLOCKED, TASK-032:TODO | Not Run |
| AC-015 | TST-015 | Project có 2 video track, audio và text thực hiện split/trim/move/delete, undo/redo; mở lại khớp revision và autosave lỗi không mất dirty st | TASK-015:BLOCKED, TASK-017:BLOCKED, TASK-018:BLOCKED, TASK-032:TODO | Not Run |
| AC-016 | TST-016 | Text Việt, overlay, volume/mute/fade và nhập/sửa SRT hiển thị/ra file đúng trên fixture; preset 9:16,16:9,1:1 không stretch sai. | TASK-019:TODO, TASK-032:TODO | Not Run |
| AC-017 | TST-017 | Export đúng project revision, output được probe/hash trước ready; cancel/crash không sinh artifact ready giả; UI inbox dùng được trong khi e | TASK-015:BLOCKED, TASK-020:TODO, TASK-032:TODO | Not Run |
| AC-018 | TST-018 | Mỗi target giữ account/destination/caption/privacy/media riêng; preview đúng variant; sửa variant tăng revision và invalidates approval cũ. | TASK-021:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-019 | TST-019 | Lịch giữ UTC + timezone, grant đúng snapshot; restart/clock jump/misfire/429/401/unknown và cancel race xử lý theo state machine; không tự b | TASK-022:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-020 | TST-020 | YouTube và Facebook Page có real-account acceptance khi được cho phép; Instagram bật sau media-transfer gate; TikTok chỉ bật nếu eligibility | TASK-023:TODO, TASK-024:TODO, TASK-025:TODO, TASK-026:TODO, TASK-032:TODO | Not Run |
| AC-021 | TST-021 | Rule render→prepare→schedule chạy trên action allowlist; dry-run không network write; event dedup, loop guard và lịch sử rule version rõ. | TASK-027:TODO, TASK-032:TODO | Not Run |
| AC-022 | TST-022 | Backup snapshot/manifest nhất quán, checksum và restore sang thư mục mới; secret không trong backup mặc định; restored schedules pause/recon | TASK-003:DONE, TASK-028:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-023 | TST-023 | CI kiểm Rust/TS/contracts/native fixtures, artifacts Windows/macOS có signing/update validation và schema compatibility; diagnostics opt-in/ | TASK-031:BLOCKED, TASK-032:TODO | Not Run |
| AC-024 | TST-024 | 17 màn hình đặc tả có loading/empty/error/offline/permission/unknown phù hợp; tiếng Việt, keyboard, focus/200% scale và contrast được kiểm c | TASK-001:IN_PROGRESS, TASK-007:IN_PROGRESS, TASK-011:IN_PROGRESS, TASK-018:BLOCKED, TASK-021:IN_PROGRESS, TASK-029:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-025 | TST-025 | Core email/editor/publishing chạy khi không cài OpenClaw; bridge optional có version/auth/scope; source reuse chỉ sau license gate và không  | TASK-013:BLOCKED, TASK-030:TODO, TASK-032:TODO | Not Run |
| AC-026 | TST-026 | Sửa content/media/target/time làm grant cũ vô hiệu; scheduler chỉ chạy grant còn hợp lệ. | TASK-008:IN_PROGRESS, TASK-021:IN_PROGRESS, TASK-022:IN_PROGRESS, TASK-023:TODO, TASK-024:TODO, TASK-025:TODO, TASK-026:TODO, TASK-027:TODO, TASK-032:TODO | Not Run |
| AC-027 | TST-027 | Timeout/crash sau dispatch giữ unknown; reconcile trước retry; thiếu remote evidence chuyển needs_review. | TASK-005:DONE, TASK-008:IN_PROGRESS, TASK-012:BLOCKED, TASK-013:BLOCKED, TASK-014:BLOCKED, TASK-022:IN_PROGRESS, TASK-023:TODO, TASK-024:TODO, TASK-025:TODO, TASK-027:TODO, TASK-032:TODO | Not Run |
| AC-028 | TST-028 | Local và provider_scheduled không cùng publish; chỉ báo remote-scheduled sau remote ID xác nhận. | TASK-011:IN_PROGRESS, TASK-022:IN_PROGRESS, TASK-023:TODO, TASK-024:TODO, TASK-032:TODO | Not Run |
| AC-029 | TST-029 | Unknown unread không là 0, partial history có coverage, provider Page/OA không thay personal. | TASK-004:IN_PROGRESS, TASK-005:DONE, TASK-007:IN_PROGRESS, TASK-010:IN_PROGRESS, TASK-012:BLOCKED, TASK-013:BLOCKED, TASK-014:BLOCKED, TASK-026:TODO, TASK-030:TODO, TASK-032:TODO | Not Run |
| AC-030 | TST-030 | Crash giữa page/cursor replay an toàn, tombstone đúng account và không xóa vì page thiếu item. | TASK-003:DONE, TASK-005:DONE, TASK-006:IN_PROGRESS, TASK-009:TODO, TASK-032:TODO | Not Run |
| AC-031 | TST-031 | Stale save bị conflict; sửa project không đổi artifact lịch cũ; grant gắn revision/hash. | TASK-003:DONE, TASK-008:IN_PROGRESS, TASK-015:BLOCKED, TASK-017:BLOCKED, TASK-018:BLOCKED, TASK-019:TODO, TASK-020:TODO, TASK-021:IN_PROGRESS, TASK-022:IN_PROGRESS, TASK-027:TODO, TASK-032:TODO | Not Run |
| AC-032 | TST-032 | Custom command/resource/account/path đều kiểm ở Rust; worker media không có provider token. | TASK-002:IN_PROGRESS, TASK-004:IN_PROGRESS, TASK-006:IN_PROGRESS, TASK-008:IN_PROGRESS, TASK-010:IN_PROGRESS, TASK-012:BLOCKED, TASK-013:BLOCKED, TASK-014:BLOCKED, TASK-015:BLOCKED, TASK-016:IN_PROGRESS, TASK-017:BLOCKED, TASK-020:TODO, TASK-029:IN_PROGRESS, TASK-030:TODO, TASK-031:BLOCKED, TASK-032:TODO | Not Run |
| AC-033 | TST-033 | Sau restore pause scheduler và reconcile dispatching/unknown trước cho phép tiếp tục. | TASK-028:IN_PROGRESS, TASK-031:BLOCKED, TASK-032:TODO | Not Run |
| AC-034 | TST-034 | Mặc định needs_review; catch-up/skip do người dùng chọn với max lateness; timezone DST ambiguous không đoán. | TASK-022:IN_PROGRESS, TASK-032:TODO | Not Run |
| AC-035 | TST-035 | Partial publication không là success toàn bài; retry target lỗi không đăng lại target đã published. | TASK-021:IN_PROGRESS, TASK-022:IN_PROGRESS, TASK-023:TODO, TASK-024:TODO, TASK-025:TODO, TASK-027:TODO, TASK-032:TODO | Not Run |
| AC-036 | TST-044 | UI desktop tạo/mở và lưu project draft cục bộ; trong Chat AI người dùng chọn loại video (ví dụ kể chuyện hoặc review sản phẩm), thời lượng,  | TASK-032:TODO, TASK-033:IN_PROGRESS | Not Run |
| AC-037 | TST-045 | Với provider/model đã được duyệt và capability được xác minh, kịch bản tạo thành storyboard có thể sửa gồm nhân vật, bối cảnh, hoạt động và  | TASK-032:TODO, TASK-034:BLOCKED | Not Run |
| AC-038 | TST-046 | Batch tạo trạng thái riêng cho từng cảnh/biến thể, thể hiện provider/model và thông tin chi phí đã xác minh; retry lỗi không tạo lại item đã | TASK-032:TODO, TASK-035:BLOCKED | Not Run |
| AC-039 | TST-047 | Mở lại project khôi phục script, storyboard, reference/AI asset refs, batch item states, revisions và bản dựng; mất kết nối hoặc restart khô | TASK-032:TODO, TASK-035:BLOCKED | Not Run |
| AC-040 | TST-048 | Các scene/clip được duyệt tạo timeline draft qua EditorAdapter đã kiểm chứng; project revision, thứ tự clip và asset refs giữ được khi save/ | TASK-032:TODO, TASK-036:BLOCKED | Not Run |
| AC-041 | TST-049 | Từ kịch bản đã chọn, người dùng có thể yêu cầu EverAI tạo voice-over với voice/configuration được API xác nhận; nghe mẫu cục bộ được phân bi | TASK-032:TODO, TASK-037:BLOCKED | Not Run |

## Known limitations at this point
- No native launch, Windows run, signing, updater, real provider/account, OpenCut spike or render has been run.
- Personal connectors (Messenger/Zalo/WhatsApp) and TikTok Direct Post are pending/blocked; UI must show that honestly.
