# Dữ liệu và hợp đồng IPC

Thiết kế đề xuất cho SQLite local; chưa có DB/schema/migration thực thi. ID/field bên dưới là hợp đồng mục tiêu, không suy ra từ database hiện có. Gắn với [kiến trúc](architecture.md), [video](video-pipeline.md) và [plan](../docs/plans/lumina-veyra-full-system-20261212.json).

## 1. Quy ước dữ liệu

- ID local là chuỗi ID sinh ở backend, không dùng remote ID làm PK toàn cục. Remote identity luôn kèm provider + account + loại resource.
- Timestamp persisted: UTC epoch milliseconds; API provider đổi đơn vị tại adapter. Lịch giữ thêm IANA timezone và giờ wall-clock người dùng chọn. JSON không dùng số nguyên vượt độ chính xác JS.
- DTO có `schemaVersion`; provider payload chưa chuẩn hóa không đưa thẳng vào UI. Nội dung đặc thù nằm trong typed extension có version.
- `revision` tăng khi sửa nháp/project/post. Ghi với `expectedRevision`; stale write trả `CONFLICT` và dữ liệu hiện tại, không last-write-wins âm thầm.
- `account_id` là scope bắt buộc. Backend kiểm resource thuộc account trước mọi read/write, không chỉ tin bộ lọc UI.
- Null thể hiện chưa biết, không thay bằng số 0. `unread_count = null` khi provider không hỗ trợ/đang tải; `0` khi đã xác định không có unread.

## 2. Mô hình entity

| Entity | Trường chính đề xuất | Quan hệ/ràng buộc |
|---|---|---|
| accounts | id, provider, account_kind, remote_user_id, display_name, state, secret_ref, capability_version | Unique provider + account_kind + remote_user_id; không lưu token |
| account_capabilities | account_id, capability, support, reason, verified_at, version | PK account + capability; support gồm available/unsupported/unverified |
| sync_states | account_id, resource_scope, cursor, backfill_from, backfill_to, last_success_at, state | PK account + scope; cursor Graph theo folder |
| conversations | id, account_id, remote_id, kind, subject, last_activity_at, unread_count, deleted_at | Unique account + remote_id; không gộp hội thoại khác kênh |
| participants | id, account_id, remote_id, address, display_name | ID gắn account; tên hiển thị không phải identity |
| conversation_members | conversation_id, participant_id, role | PK conversation + participant; scope phải cùng account |
| messages | id, account_id, conversation_id, remote_id, direction, sender_id, text, body_ref, remote_at, local_seq, delivery_state, deleted_at | Unique account + remote_id khi remote_id có; local outbox dùng local ID |
| message_recipients | message_id, participant_id, kind | kind to/cc/bcc; không mất semantics email |
| attachments | id, account_id, message_id, remote_id, filename, mime, size, blob_ref, download_state | File chưa tải có blob_ref null |
| message_labels | message_id, label_id | M:N, không ép Gmail label thành một folder duy nhất |
| labels | id, account_id, remote_id, name, origin | Remote/local phân biệt; folder Graph ánh xạ có scope |
| contacts | id, display_name, notes, created_at | Contact local do người dùng quản lý |
| contact_identities | contact_id, account_id, participant_id | Link do người dùng xác nhận; không tự gộp theo tên/avatar |
| drafts | id, account_id, conversation_id, body, recipients, revision, updated_at | Nháp gửi không đổi tài khoản âm thầm |
| outbox_operations | id, account_id, draft_id, draft_revision, idempotency_key, state, remote_id, dispatched_at | Unique idempotency_key; snapshot nội dung bất biến |
| media_assets | id, content_hash, managed_path, original_name, mime, size, duration_ticks, timebase, probe_state | Blob vật lý dedup theo hash; resource permissions vẫn độc lập |
| media_derivatives | id, asset_id, kind, settings_hash, managed_path, state | Proxy/thumbnail/waveform; cache có thể tạo lại |
| video_projects | id, title, current_revision, engine_id, engine_version, updated_at | Source engine/version tường minh |
| project_revisions | id, project_id, revision, schema_version, document_json, document_hash | Unique project + revision; immutable |
| project_asset_refs | project_revision_id, asset_id, role | Giữ file còn được revision dùng |
| render_artifacts | id, project_revision_id, settings_hash, output_asset_id, state, verified_at | Input revision và output immutable; không ghi đè render cũ |
| posts | id, title, current_revision, aggregate_state | Aggregate state tính từ targets |
| post_revisions | id, post_id, revision, content_json, created_at | Nội dung gốc bất biến theo revision |
| post_targets | id, post_revision_id, account_id, destination_id, variant_json, artifact_id, state, remote_id, remote_url | Đích cụ thể: channel/Page/profile; không chỉ provider |
| schedules | id, target_id, due_at_utc, timezone, wall_time, execution_mode, misfire_policy, grant_id, remote_schedule_id | Một schedule đang active cho một target revision |
| action_grants | id, action, target_id, revision_hash, artifact_hash, schedule_hash, expires_at, revoked_at | Duyệt ràng buộc đúng payload, không boolean toàn cục |
| jobs | id, kind, resource_id, idempotency_key, state, run_after, lease_owner, lease_until, attempt, cancel_requested_at | Unique logical idempotency_key; durable queue |
| job_attempts | id, job_id, attempt, started_at, dispatched_at, finished_at, outcome, safe_error_code, remote_request_id | Unique job + attempt; không chứa secret/body |
| automation_rules | id, version, enabled, trigger_json, actions_json, scope_json | Chỉ action allowlist; không raw shell/SQL |
| automation_runs | id, rule_id, rule_version, event_id, state | Unique rule version + event ID chống vòng lặp/trùng |
| notifications | id, source_key, account_id, resource_id, read_at, created_at | Dedup source_key; preview theo privacy setting |
| audit_events | id, occurred_at, actor_kind, action, resource_kind, resource_id, outcome | Append-only theo service, không nội dung thư |
| settings | key, schema_version, value_json | Không credential |
| backup_records | id, created_at, schema_version, manifest_hash, state, location | Không bao gồm token mặc định |

`document_json` của editor là nguồn chuẩn timeline. Không đồng thời lưu một bộ bảng clips/tracks có thể sửa độc lập gây hai nguồn chuẩn. Trích xuất summary để tìm kiếm chỉ là projection có thể rebuild.

```mermaid
erDiagram
    ACCOUNTS ||--o{ CONVERSATIONS : owns
    CONVERSATIONS ||--o{ MESSAGES : contains
    MESSAGES ||--o{ ATTACHMENTS : has
    ACCOUNTS ||--o{ SYNC_STATES : tracks
    VIDEO_PROJECTS ||--o{ PROJECT_REVISIONS : versions
    PROJECT_REVISIONS ||--o{ PROJECT_ASSET_REFS : references
    MEDIA_ASSETS ||--o{ PROJECT_ASSET_REFS : used_by
    PROJECT_REVISIONS ||--o{ RENDER_ARTIFACTS : renders
    POSTS ||--o{ POST_REVISIONS : versions
    POST_REVISIONS ||--o{ POST_TARGETS : targets
    RENDER_ARTIFACTS ||--o{ POST_TARGETS : attaches
    POST_TARGETS ||--o{ SCHEDULES : schedules
    ACTION_GRANTS ||--o{ SCHEDULES : authorizes
    JOBS ||--o{ JOB_ATTEMPTS : attempts
```

## 3. Query, index và consistency dự kiến

Index ứng viên để thử trên fixture, chưa có EXPLAIN hoặc benchmark:

| Truy vấn | Index ứng viên | Đánh đổi |
|---|---|---|
| Inbox theo account và gần nhất | conversations(account_id, last_activity_at DESC, id DESC) | Thêm chi phí update khi tin mới đến |
| Inbox hợp nhất | conversations(last_activity_at DESC, id DESC) | Có thể cần index riêng cho filter phổ biến sau đo |
| Tin trong hội thoại | messages(conversation_id, remote_at, local_seq, id) | Remote time trùng phải có tie-breaker |
| Claim job due | jobs(state, run_after, id) | State transitions cập nhật index; batch ngắn |
| Dedup từ xa | messages(account_id, remote_id), conversations(account_id, remote_id) | Unique constraints, xử lý null pending send |
| Project revisions | project_revisions(project_id, revision) unique | Lưu history tăng dung lượng |
| Lịch | schedules(due_at_utc, target_id) | Chỉ lấy active schedules theo state join được đo |

Pagination keyset có tuple timestamp + ID; limit mặc định đề xuất 50, max 200. `nextCursor` opaque, gắn filter/sort; cursor không đúng filter bị từ chối. Khi bản ghi đổi vị trí giữa các page có thể xuất hiện lại: client dedup ID và có thao tác refresh; không quảng cáo snapshot pagination nếu chưa triển khai snapshot token.

FTS5 cho subject/plain text/contact/title; không index cookie/HTML thô/file binary. Tiếng Việt kiểm bộ có dấu/không dấu, prefix và thứ hạng; không hứa search semantic. Cập nhật index cùng transaction dữ liệu hoặc qua projection queue có hiển thị lag. [SQLite FTS5](https://sqlite.org/fts5.html).

Transaction ngắn: sync page + cursor; draft revision + outbox snapshot; approval + schedule + enqueue intent; job claim + lease; remote result + audit. Không transaction nào bao bọc network request. Claim dùng compare-and-set trong write transaction; lease heartbeat bằng thời gian backend, phát hiện clock jump. Side-effect attempt lưu `dispatching` trước network; crash trong khoảng này coi kết quả không rõ.

## 4. Hợp đồng IPC

Tên dưới là **command nội bộ đề xuất**, không phải endpoint provider đã kiểm chứng. Frontend gọi wrapper typed; DTO Rust là nguồn generate TS, kiểm thêm runtime tại boundary. Không xuất arbitrary SQL, arbitrary URL fetch hoặc raw process command.

Desktop kết nối tiến trình `lumina serve-http` mà người dùng đã khởi chạy. CLI lắng nghe tại cổng động trên `127.0.0.1`. Client gửi bearer token theo phiên qua header và dùng Origin trong allowlist. Endpoint `POST /v1/dispatch` nhận `{requestId, schemaVersion, command, input}`, trả envelope có `data` hoặc `error`. Giao thức JSONL qua `lumina serve` vẫn phục vụ client dòng lệnh. Credential của provider được lưu trong OS keyring.

Envelope request: `requestId`, `schemaVersion`, `input`. Result: `data` hoặc `error {code, message, retryable, requestId, detailsSafe}`. Mọi mutation nhận `idempotencyKey` nếu có thể gây side effect; chỉnh tài liệu nhận `expectedRevision`.

| Nhóm/command | Input chính | Output/validation |
|---|---|---|
| account_list / account_capabilities | filter | AccountDTO; không secret; capability có reason |
| account_connect_start/status/cancel | provider, accountKind, attemptId | LoginAttemptDTO; callback code chỉ native |
| account_disconnect | accountId, mode | mode giữ/xóa cache; pause jobs, revoke khi hỗ trợ |
| sync_now / sync_status | accountId, scope | SyncDTO gồm backfill range, stale, lastSuccess |
| conversation_list / conversation_get | accountIds, filter, cursor, limit / id | Paginated DTO; kiểm account scope |
| message_list / message_set_read | conversationId, cursor / messageIds, isRead | Capability + pending remote state |
| draft_save / draft_send | draftId, expectedRevision / revision, grant | DraftDTO / OutboxDTO; không gửi nhầm revision |
| contact_save / contact_link | contact, identity, expectedRevision | Không link identity khác account bằng suy đoán |
| search_query | text, accountIds, kinds, cursor, limit | Result snippets escaped, resource references |
| media_import / media_relink | native picker reference / assetId, selectedFile | jobId / identity-check result; UI không cấp quyền path tùy ý |
| media_list / media_delete | filter / assetId, deleteMode | Reference count, soft delete; chặn xóa file đang render |
| project_create/load/save | projectId, document, expectedRevision | ProjectDTO; engine/schema version, asset IDs hợp lệ |
| editor_capabilities | engineId | Feature set thực sự đã qua test của adapter |
| render_start/status/cancel | projectRevisionId, preset / jobId | job/artifact; cancel không báo thành công trước worker dừng |
| post_save / post_validate | postId, variants, expectedRevision | Revision; lỗi theo từng target, privacy và capability |
| post_approve_schedule | targetIds, revisionHashes, times, executionMode | Grants + schedules; atomic local intent |
| schedule_cancel / schedule_reschedule | scheduleId, expectedRevision, newTime | Đối soát cancel remote nếu đã submit |
| job_list / job_retry / job_reconcile | filter / jobId | Không retry side effect unknown chưa reconcile |
| automation_save/enable/run_history | rule, scope, expectedRevision | Validate DAG/allowlist, version và dry-run |
| backup_create/inspect/restore | native location reference, backupId | Background job; restore xác nhận thay thế dữ liệu |
| settings_get/update / diagnostics_export | keys / patch / redaction options | Không secrets; export opt-in |

| Sidecar command | Input | Output |
|---|---|---|
| `ai_cli_detect` | `{}` | Danh sách provider đã cài/cấu hình; không có credential |
| `ai_anthropic_models` | `{}` | Danh sách model Claude hoặc lỗi an toàn |
| `ai_openai_models` | `{}` | Danh sách model OpenAI hoặc lỗi an toàn |
| `ai_prompt_build` | `{kind, ...dữ liệu}` (`cli/src/services/prompts/mod.rs`) | chuỗi prompt; CLI giữ câu chữ và giới hạn độ dài (đơn vị UTF-16). Trình duyệt không có CLI dùng `desktop/src/prompts/browser.ts`, khớp qua `cli/fixtures/ai-prompts.json` |
| `ai_cli_start` | `jobId`, provider, model, effort, prompt, images | `{}` sau khi job được nhận; lỗi provider trả trong `error` |
| `ai_cli_poll` | `jobId` | `ChatPoll` với `status`, `phase`, `text`, lỗi an toàn và thời gian chạy |
| `ai_cli_cancel` | `jobId` | `{}` sau khi yêu cầu hủy được xử lý |
| `shop_mcp_open` | `shop`, `accountId` cho TikTok/TikTok Shop, `url` tùy chọn cho hai nền tảng này | Mở trình duyệt ở hồ sơ đã chọn để người dùng đăng nhập hoặc xem liên kết tìm kiếm/sản phẩm hợp lệ. Shopee dùng hồ sơ theo sàn. |
| `shop_products_search` | `shop`, `query`, `accountId` cho TikTok/TikTok Shop | Trả sàn, tài khoản nguồn, thời điểm quan sát, danh sách sản phẩm và liên kết tìm kiếm. TikTok và TikTok Shop chỉ trả liên kết tìm kiếm (`source: search-link`, `products: []`) cho đến khi có bằng chứng xác minh trang sản phẩm bằng tài khoản thử nghiệm được phép. Chỉ mở trình duyệt trong hồ sơ đã chọn khi người dùng yêu cầu mở liên kết. |
| `shop_mcp_logout` | `shop` (`tiktok` hoặc `tiktokshop`), `accountId` (32 ký tự hex thường) | Xóa phiên MCP cục bộ của đúng hồ sơ. Cài đặt giữ tên và ID tài khoản đã lưu. |
| `resources_snapshot` | `{}` | CPU/RAM của CLI và tiến trình con do CLI chạy; không trả command/args/env |
| `resources_stop` | `pid` | `{}`; CLI chỉ dừng PID con nằm trong allowlist đã lấy từ snapshot |
| `system_overview` | `sort`, `query` | CPU/RAM/ổ đĩa/process từ CLI local; query giới hạn độ dài, không lấy process args/env |
| `project_store_list` | `{}` | JSON của các project đã lưu |
| `project_store_save` | `id`, `json`, `keep` | Ghi project và xóa blob cũ không còn tham chiếu |
| `project_store_remove` | `id` | Xóa thư mục project theo ID đã validate |
| `app_state_get` / `app_state_put` | `name` / `name`, `json` | Lưu/đọc trạng thái nhỏ của giao diện Agent |
| `storage_location_get` / `storage_location_set` | `{}` / `path` | Đọc/đổi root lưu; lựa chọn thư mục vẫn do native picker |
| `storage_location_suggestions` | `{}` | Gợi ý Desktop và Google Drive đã đồng bộ cục bộ |
| `media_gen_configured` / `media_gen_providers` | `{}` | Trạng thái provider tạo ảnh/video; không trả key |
| `media_gen_start` | `requestId`, `kind`, `prompt`, `aspectRatio`, `durationSeconds`, `refs`, `provider` | Bắt đầu yêu cầu Google/OpenAI; ảnh tham chiếu bị giới hạn kích thước và MIME type |
| `media_gen_poll` | `requestId` | Trạng thái job và nội dung kết quả base64 khi hoàn tất |
| `remotion_gen_providers` | `{}` | Kiểm tra CLI agent và công cụ render có trên máy |
| `remotion_gen_start` | `requestId`, `provider`, `description`, `aspectRatio`, `durationSeconds`, `references`, `style`, `font`, `narration`, `voice` | Chạy agent và render Remotion cục bộ trong CLI |
| `remotion_gen_poll` | `requestId` | Trạng thái các bước và video base64 khi hoàn tất |
| `PUT /v1/projects/{id}/blobs/{name}` | Binary body tối đa 200 MiB | Lưu blob theo ID và tên file đã validate |
| `GET /v1/projects/{id}/blobs/{name}` | Path ID/name | Đọc blob đã lưu; response binary |
| `ai_cli_login` | `provider` | `{}` sau khi mở luồng đăng nhập của provider |
| `secret_status` | `{}` | Tên, nguồn và ID key đã lưu; không trả giá trị key |
| `secret_set` | `name`, `value` | `{}`; chỉ CLI ghi keyring |
| `secret_manage` | `name`, `id`, `remove` | `{}`; chỉ CLI cập nhật keyring |
| `secret_clear` | `name` | `{}`; chỉ CLI xóa keyring |

`jobId` được kiểm tra ở CLI trước khi chạy. Capability cho phép spawn đúng `binaries/lumina` với `serve-http` (và `serve` trong thời gian giữ tương thích JSONL); không cho phép command hay argv tùy ý. `serve-http` lấy port động trên loopback, token mới mỗi process, và chỉ gửi token một lần qua pipe cha-con. Các command family ngoài AI vẫn còn Tauri handlers và chưa được migrate. Source package `cli/` có Cargo manifest/lock độc lập, không phụ thuộc crate hoặc source trong `desktop/`; desktop crates nằm dưới `desktop/crates/`. Cả hai thư mục vẫn thuộc cùng một Git repository cha.

Error codes chuẩn: `INVALID_INPUT`, `NOT_FOUND`, `ACCOUNT_MISMATCH`, `CAPABILITY_UNAVAILABLE`, `AUTH_REQUIRED`, `VAULT_LOCKED`, `CONFLICT`, `RATE_LIMITED`, `OFFLINE`, `REMOTE_RESULT_UNKNOWN`, `MEDIA_MISSING`, `UNSUPPORTED_FORMAT`, `DISK_FULL`, `CANCEL_PENDING`, `SCHEMA_INCOMPATIBLE`, `INTERNAL`.

Event: `account.changed`, `sync.progress`, `conversation.changed`, `job.progress`, `render.completed`, `post.target_changed`, `notification.created`. Envelope `eventId`, `resourceId`, `resourceRevision`, `occurredAt`; payload không secret và hạn chế body. Event là invalidation, không cam kết delivery; reconnect phải query lại. Progress coalesce, không ghi DB mỗi frame.

## 5. Connector interfaces

`ConnectorDescriptor`: provider, accountKind, version, capabilities, authMethod. Capabilities tách `list_conversations`, `read_messages`, `history_backfill`, `send_text`, `send_attachment`, `mark_read`, `publish_video`, `publish_text`, `provider_schedule`, `reconcile_send`, `reconcile_publish`, `inbound_push`.

`AccountConnector`: connect/reconnect, disconnect/revoke, capabilities, syncPage, readResource, sendMessage, reconcileMessage. `PublisherConnector`: validateTarget, prepareUpload, upload, publish, queryPublication, cancelRemoteSchedule. Không bắt connector chưa hỗ trợ phải trả list rỗng giả thành công.

`SyncPage`: upserts, tombstones, nextCursor, isComplete, coverage. Tombstone phải xác minh account/resource; không suy deleted chỉ vì không thấy ở một page giới hạn.

## 6. State machines

Account: `disconnected → authorizing → connected → syncing → connected`; có nhánh `reauth_required`, `degraded`, `unsupported`, `paused`. Chỉ có cookie không đủ chứng minh `connected`; cần probe an toàn hoặc nhãn session chưa kiểm chứng.

Outbox: `draft → queued → dispatching → sent`; lỗi chắc chắn trước dispatch → `retry_wait`/`failed`; timeout/crash sau dispatch → `unknown → reconciling → sent|needs_review`. Không chuyển `unknown` trực tiếp sang gửi lại.

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> ready: validation và approval
    ready --> scheduled
    scheduled --> uploading: worker claim
    uploading --> publishing
    publishing --> processing
    processing --> published: xác nhận remote
    uploading --> retry_wait: lỗi an toàn
    publishing --> unknown: timeout hoặc crash
    unknown --> reconciling
    reconciling --> published: tìm thấy remote result
    reconciling --> needs_review: không đủ bằng chứng
    retry_wait --> scheduled: budget còn
    scheduled --> cancelled: hủy trước dispatch
    publishing --> cancel_pending: yêu cầu hủy
    cancel_pending --> published: provider đã commit
    cancel_pending --> cancelled: provider xác nhận hủy
```

Job tổng quát có `queued`, `running`, `retry_wait`, `waiting_auth`, `unknown`, `succeeded`, `failed`, `cancelled`, `needs_review`. Target `unsupported`/`blocked` không tính là published. Bài tổng hợp `partially_published` khi chỉ một số target thành công; retry chỉ target lỗi, không đăng lại target đã thành công.

## 7. Lifecycle và phục hồi

Ngắt tài khoản: dừng sync và job mới, đánh dấu grant revoked, hủy/đối soát remote schedules nếu đã tạo; UI cảnh báo khi remote schedule có thể vẫn chạy. Xóa cache local tùy chọn, không tự xóa thư/bài trên provider. Revoke từ xa best effort, không báo đã revoke khi offline.

Media GC chỉ xóa blob khi không có project revision/render/post/job/backup pin. Cache proxy có thể xóa rồi tạo lại; gốc imported do app quản lý khác với file nguồn ngoài máy. Relink kiểm hash/duration/stream identity; khác nội dung yêu cầu revision mới.

Migration khi triển khai: versioned, test trên DB fixture; backup trước nâng schema; binary từ chối schema mới hơn. Restore là bản sao dữ liệu local vào thư mục mới, không phục hồi credential; lịch/job sau restore luôn pause và reconcile để không gửi lại side effect cũ.
