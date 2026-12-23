# OpenCut editor và pipeline video, bao gồm tạo video bằng AI

Phạm vi: **tạo video bằng AI theo yêu cầu mới**, biên tập dựa trên source OpenCut, quản lý media và đưa video đã xuất vào luồng hẹn giờ đăng. Đây là thiết kế tích hợp, chưa có source editor hoặc AI provider được nối vào ứng dụng và chưa chạy thử.

## 1. Source và chiến lược tích hợp

Upstream người dùng chỉ định: [OpenCut](https://github.com/opencut-app/opencut). Snapshot rewrite `e668010778568641babef2cc40be4703ae6916d6`; classic `cf5e79e919144200294fb9fed22a222592a0aeea` do [README upstream](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/README.md) dẫn chiếu.

Chọn spike tách editor classic trong shell React trước. Không fork toàn website, auth, PostgreSQL, billing hoặc backend cloud sang app local. Cần cắt dependency Next-specific/route/server khỏi editor. UI/editor modules có thể dùng lại chỉ khi dependency graph và license cho phép; không coi `timeline-store` là editing engine vì source ghi đây là UI state, core logic thuộc EditorCore.

Source đã đọc:

- `apps/web/package.json`: classic có React, Next và các dependency media; cần inventory subset, không copy toàn dependency list.
- `apps/web/src/timeline/timeline-store.ts`: snapping/ripple/expanded UI state.
- `apps/web/src/services/renderer/scene-exporter.ts`: canvas renderer, export qua Mediabunny, `opencut-wasm` time types; output hiện dùng `BufferTarget` và ArrayBuffer.
- `apps/web/src/export/index.ts`: export format/options/result contracts.
- `LICENSE`: classic MIT tại snapshot. Vẫn audit riêng `opencut-wasm`, dependency transitive và asset.

Vì exporter có đường buffer toàn output, spike phải đo peak RAM; không mặc định nhận video dài/4K hoặc gửi ArrayBuffer lớn qua JSON IPC. Đây là giới hạn thiết kế phải giải quyết trước hỗ trợ workload lớn.

## 2. Phạm vi editor

| Nhóm | Bản đầu editor | Mở rộng sau bằng chứng |
|---|---|---|
| Project | Tạo/mở/lưu, rename, aspect ratio, FPS, autosave và revision | Template/cộng tác nhiều máy |
| Timeline | Nhiều track video/ảnh/audio/text, split, trim, move, delete, zoom, snap, undo/redo | Nested sequence, advanced ripple, multi-camera |
| Hình ảnh | Scale, crop, position, rotation, opacity, nền canvas | Advanced keyframes, grading, effect library |
| Text | Tiếng Việt, font được cấp phép, size/color/alignment | Animation typography nâng cao |
| Audio | Volume, mute, fade, đồng bộ timebase | Mixing nâng cao, noise reduction |
| Phụ đề | Nhập SRT, sửa thời điểm/nội dung, burn-in theo preset | ASR local/cloud sau yêu cầu riêng |
| Export | Preset 9:16/16:9/1:1; MP4 nếu codec khả dụng; progress/cancel | 4K/HDR/GPU acceleration sau benchmark |

Danh sách trên là yêu cầu adapter Veyra, không khẳng định mọi mục đã có sẵn trong OpenCut. Feature chưa đạt thì UI nêu rõ và task chưa DONE. Không tự lấy nhạc/font/template của CapCut.

## 3. EditorAdapter contract đề xuất

- `getCapabilities()` trả feature set, supported document versions, preview/export backends đã verified.
- `openProject(document, assetResolver)` và `serializeProject()` xử lý document versioned.
- `applyCommand(command, expectedRevision)` cho split/trim/move/text/audio; validation clip bounds, track compatibility và timebase.
- `subscribeChanges()` phát thay đổi command/revision, không persist mỗi frame.
- `undo()`/`redo()` có stack theo project; đổi project không mang command cũ theo.
- `createRenderPlan(projectRevision, exportPreset)` tạo immutable plan với resource refs, font refs và engine version.
- `previewSeek(time)`/`previewPlay()` là thao tác interactive; export không sửa playhead hoặc document.
- `dispose()` giải phóng decoder, frame buffers, object URLs và listeners.

Document canonical bọc payload OpenCut với `schemaVersion`, `engineId`, `engineVersion`, `timebase`, `frameRate {numerator, denominator}`, `canvas`, `assetRefs` và hash. Không tự đổi format source upstream chưa khảo sát. Migrations adapter có fixture before/after, không tự mở rồi lưu đè project version mới hơn.

Time trên timeline dùng ticks/rational phù hợp source pin, không milliseconds float cộng dồn. JS DTO biểu diễn tick bằng integer an toàn hoặc decimal string; rounding chỉ tại boundary. Clip có source in/out khác timeline start/duration; thay tốc độ phải ánh xạ hai trục rõ ràng. Không hứa speed ramp trong MVP.

## 4. Import và media ownership

1. Native picker cấp quyền file, backend probe định dạng/kích thước/duration/stream/rotation.
2. Stream copy vào managed media root, hash, ghi file tạm rồi atomic rename; DB chỉ đánh dấu ready khi file hợp lệ.
3. Asset reference dùng ID, không expose đường dẫn tùy ý cho editor. UI lấy preview URL qua resolver có scope.
4. Tạo proxy/thumbnail/waveform nền, queue bounded. Proxy key gồm hash gốc + settings + decoder version.
5. File không decode được: hiển thị lý do, không tạo clip “ready” giả. MOV/VFR/HEVC có thể cần transcode; kiểm trên từng OS.
6. Đề xuất mặc định managed copy để project không hỏng khi di chuyển file nguồn. Tùy chọn external reference phải có relink và nhãn file thiếu; không xóa file nguồn ngoài app khi xóa asset.

## 5. Preview và export backend

### Spike A: preview/export gốc OpenCut

Thử render path classic trên WebView2 Windows và WKWebView macOS, kiểm WASM, codec APIs và font. Browser Chrome pass không suy ra native webview pass. Dùng project fixture hai clip, một ảnh/text Việt và một audio; đo seek, peak RAM và A/V sync.

### Spike B: worker export và proxy native

FFmpeg native là backend đề xuất cho probe/proxy và một tập render operation được compiler hỗ trợ. [FFmpeg docs](https://ffmpeg.org/ffmpeg.html). Nếu dùng FFmpeg cho export, phải có compiler từ render plan sang operation allowlist và test tương đương preview/export; không “chuyển JSON OpenCut sang FFmpeg” một cách không xác định.

Không hỗ trợ operation thì validation chặn export, có reason; không âm thầm bỏ effect/text/audio. Chỉ enable backend sau fixture equivalence. Worker nhận asset IDs đã resolve, plan hash và output handle; không credential publisher.

Nếu export cần môi trường JS/browser riêng để giữ renderer OpenCut, spike phải đánh giá packaging/process/resource và tác động runtime; chưa thêm Chromium sidecar mặc định. Nếu cả hai đường không đạt trên hai OS, task editor export bị blocked và thiết kế adapter phải được xét lại trước phát hành.

## 6. Render lifecycle

```mermaid
sequenceDiagram
    participant U as Editor UI
    participant C as Rust core
    participant D as SQLite
    participant W as Media worker
    participant P as Publisher
    U->>C: Save project revision
    C->>D: Commit immutable document
    U->>C: Render revision + preset
    C->>D: Create job + asset pins
    C->>W: Validated render plan
    W-->>C: Progress / completion
    C->>C: Probe output + checksum
    C->>D: Mark artifact ready
    U->>C: Create target from artifact
    C->>P: Publish approved snapshot when due
```

Output dùng file tạm trong app root; worker thành công và probe/checksum đạt mới rename và đánh dấu ready. Mất process trước commit: reconcile temp/manifest, không dùng file partial để đăng. Hủy: yêu cầu dừng process, chờ xác nhận, dọn file tạm an toàn và ghi cancelled. Asset gốc được pin trong lúc job chạy.

MVP một export nặng tại một thời điểm, proxy queue riêng ưu tiên thấp; concurrency/config sau đo. Worker không ghi DB chính trực tiếp. Progress coalesce; UI có thể đổi màn hình nhưng export vẫn chạy. Quit phải báo job đang chạy và lựa chọn rõ ràng; không nói vẫn chạy sau Quit nếu không có daemon.

## 7. Chất lượng, disk và tính nhất quán

Render key gồm project revision hash + asset hashes + preset + engine/font versions. Sửa project không làm đổi artifact của lịch đã duyệt. Muốn dùng render mới phải tạo target revision mới và duyệt lại lịch.

Kiểm fixture: split boundary frame, audio start/end, Unicode/font fallback, rotation, 29.97 fps rational, VFR source, mixed sample rate, missing file, out-of-disk, cancel, crash, reopen. Budget đề xuất A/V lệch không quá 1 frame trong video mẫu 10 phút; cần đo và lưu evidence, chưa đạt mặc định.

Không suy byte-identical giữa GPU/codec backend. Dùng semantic/pixel/audio tolerance được ghi cụ thể, so sánh frames ở các checkpoint. Hỗ trợ HDR/color management nâng cao ngoài MVP; phát hiện và cảnh báo nguồn không tương thích trước transcode.

## 8. Supply chain và cập nhật upstream

Lưu manifest upstream repo/commit/paths/license/dependency versions, patch log và fixtures. Update qua nhánh thử, rerun import/edit/export/save/reopen trên hai OS; không tự tracking `main` trong release. Giữ MIT notice, xác minh binary/WASM redistribution và [FFmpeg build licensing](https://ffmpeg.org/legal.html).

Không nhập code OpenClaw chưa rõ quyền vào subtree OpenCut. File bên thứ ba chỉ tạo khi task vendoring vượt gate và được triển khai; bản thiết kế này chưa chứa bản sao sản phẩm.

## 9. Tạo video từ kịch bản bằng AI

### Luồng sản phẩm

Một AI Video project chứa kịch bản gốc, thiết lập đầu ra, kế hoạch cảnh, nhân vật nhất quán, các lần tạo media, timeline OpenCut và các bản render. Tạo project trước khi bắt đầu để đầu vào, kết quả dở dang và lịch sử chỉnh sửa có thể mở lại.

1. Người dùng nhập kịch bản hoặc brief, tên project, ngôn ngữ, phong cách, thời lượng mục tiêu, số phiên bản và tỉ lệ khung hình. Preset dọc `9:16` là lựa chọn mặc định cho video TikTok; có thể chọn `16:9` hoặc `1:1`.
2. Tác vụ lập kế hoạch tạo bản phân cảnh, mô tả nhân vật, bối cảnh, hoạt động, nhịp và prompt cho từng cảnh. Lưu kết quả dưới dạng revision để người dùng sửa hoặc khóa các mô tả trước khi tốn lượt tạo media.
3. Người dùng xem lại kế hoạch và phạm vi batch, rồi xác nhận tạo ảnh tham chiếu hoặc clip. Mỗi scene/variant là một item job riêng có trạng thái, provider/model, thời lượng và lỗi riêng; có thể chạy lại item thất bại mà không tạo lại cả batch.
4. Kết quả sẵn sàng trở thành asset local. Veyra tự tạo timeline OpenCut nháp theo thứ tự cảnh, nối các clip hoàn tất và giữ chỗ cho item lỗi/chưa xong. Người dùng mở project để xem, đổi thứ tự, cắt, chỉnh, thêm text/âm thanh/phụ đề rồi xuất render bất biến.
5. Nút xuất bản TikTok chỉ dùng khi có publisher connector đã xác minh cho loại tài khoản cụ thể. Chọn preset 9:16 không đồng nghĩa có quyền upload hoặc lịch đăng TikTok.

Kế hoạch/nhân vật/cảnh được đề xuất bởi AI không tự thay thế bản gốc hoặc xóa clip hiện có. Thao tác tạo mới, ghi đè, hoặc tái tạo một nhóm cảnh cần lựa chọn phạm vi và xác nhận; mỗi yêu cầu mới tạo generation revision riêng.

### Phân chia trách nhiệm

| Thành phần | Trách nhiệm | Giới hạn |
|---|---|---|
| AI Video workspace | Nhập kịch bản, hiển thị plan/character/scene, chỉnh batch, trạng thái item và chat ngữ cảnh ở panel phải | Không gọi provider trực tiếp từ UI, không sửa timeline ngoài command được duyệt |
| `AICreationAdapter` | Lập kế hoạch kịch bản và gọi capability tạo ảnh/video có cấu trúc | Capability tùy provider; không giả định một provider hỗ trợ đủ plan, image, video hoặc reference images |
| Rust AI service + scheduler | Kiểm tra quota do ứng dụng đặt, lưu snapshot request, claim job, quản lý cancel/retry, báo lỗi an toàn | Không ghi secret/prompt nhạy cảm vào log; không tự retry request có kết quả remote chưa rõ |
| Asset service | Kiểm file nhận về, hash, lưu managed asset và gắn asset ID cho project item | Không coi job complete khi chưa tải/kiểm xong file |
| `EditorAdapter` (OpenCut) | Tạo timeline nháp từ scene order, preview, nối/edit clip đã tạo, lưu project revision và render | Auto-assembly chỉ bật sau khi adapter hỗ trợ insertion/serialization được kiểm chứng; không tạo nội dung AI hoặc bảo đảm khả năng của model/provider |
| Publisher connector | Đưa artifact đã duyệt tới đích có capability/quyền đã xác minh | Tách khỏi sinh video; xử lý quyền TikTok theo integration riêng |

OpenCut rewrite hiện ghi Editor API và headless batch rendering là kế hoạch tương lai, đồng thời hướng người dùng đến classic ở thời điểm hiện tại ([README upstream](https://github.com/opencut-app/opencut)). Vì vậy, không xây luồng AI dựa trên Editor API/MCP/headless chưa phát hành. Editor classic adapter và thao tác nối/export vẫn phải qua spike ở các mục 1 và 5. Nếu upstream sau này có API ổn định thì đánh giá lại adapter riêng; service AI không phụ thuộc vào API đó.

### Hợp đồng provider và dữ liệu

`AICreationAdapter` là interface nội bộ đề xuất, không phải API provider đã chọn. Capability được khai báo riêng như `script_plan`, `image_generation`, `video_generation`, `reference_image`, `job_status`, `job_cancel` và `result_download`; registry ghi rõ provider/model, phiên bản, vùng xử lý dữ liệu, giới hạn đã kiểm chứng và trạng thái `available | unsupported | unverified`. UI chỉ cho chọn thao tác mà capability được xác minh hỗ trợ.

Mỗi generation request lưu tối thiểu `projectId`, `projectRevision`, `itemId`, `provider/model`, capability, prompt snapshot hoặc reference tới prompt revision, seed nếu provider hỗ trợ, ratio/duration đã yêu cầu, `idempotencyKey` nội bộ, trạng thái, safe error code, remote request ID và asset kết quả. Provider-specific fields nằm trong extension versioned, không đưa raw response hoặc secret lên UI. Thêm entity `generation_batches`, `generation_items` hoặc cấu trúc tương đương chỉ khi implementation chốt schema cùng migration; đây là conceptual model, chưa phải migration.

Chat panel gửi context theo project/scene/selection mà người dùng đang làm việc. Chỉ đưa nội dung cần thiết sang provider; trước lần đầu dùng external provider phải nêu rõ kịch bản, prompt, reference media và dữ liệu nào rời khỏi máy. API key/OAuth credential lưu trong OS vault, không trong React, project document, SQLite content hay diagnostic log.

Request nhận `expectedProjectRevision` và idempotency key để chống enqueue trùng ở local. Idempotency phía provider, billable submission, hủy thực thi từ xa, retention, quyền dùng output và bảo đảm giữ nhất quán nhân vật đều phụ thuộc từng provider; không tuyên bố đã hỗ trợ khi chưa có kiểm chứng. Tạo lại sau timeout/kết quả không rõ chuyển sang `needs_review` trước khi dispatch lần nữa để tránh lượt tính phí trùng.

### Batch, trạng thái và phục hồi

Batch giữ trạng thái tổng hợp từ item; một item lỗi không làm mất kết quả item khác:

```text
draft → plan_queued → plan_ready → awaiting_approval
      → generation_queued → generating → assets_ready
      → editing → render_queued → rendering → exported
```

Các trạng thái kết thúc hoặc tạm thời bao gồm `waiting_auth`, `waiting_provider`, `retry_wait`, `cancel_pending`, `failed`, `unknown` và `needs_review`. Hủy batch chặn item chưa dispatch, rồi gửi cancel cho item đang chạy chỉ khi provider hỗ trợ và trả xác nhận. Job unknown không được tính hoàn tất hay auto-retry.

Batch concurrency có giới hạn ở ứng dụng; chạy một export nặng tại một thời điểm như mục 6. Không đặt số clip đồng thời, thời lượng, giá hoặc giới hạn batch cho đến khi chọn provider và đo workload. Hiện UI phải hiển thị count hoàn tất/đang chạy/lỗi, nút retry theo item, ước tính chi phí chỉ khi provider cung cấp thông tin giá đáng tin cậy; không được phỏng đoán phí hoặc cam kết đầu ra model.

### Bảo mật, chi phí và giới hạn chưa chốt

- Kịch bản, ảnh khuôn mặt/nhân vật và tài liệu tham chiếu có thể chứa dữ liệu cá nhân. Không gửi lên cloud trước khi người dùng chọn provider và chấp nhận phạm vi dữ liệu; không tái sử dụng nội dung project cho mục đích khác.
- Giới hạn ngân sách/tháng và mức tiêu hao cần được xác nhận trước khi bật tạo video tính phí. Trước khi enqueue batch, hiển thị số item, provider/model và khoản phí dự tính nếu có dữ liệu provider; yêu cầu user đặt/ngắt ngưỡng tổng chi tiêu.
- Giữ dàn nhân vật bằng reference assets là tùy chọn phụ thuộc model. Nếu provider không hỗ trợ reference, giao diện phải ghi rõ tính nhất quán không được bảo đảm.
- Content moderation, quyền với nhạc/giọng/ảnh và dữ liệu đầu ra phụ thuộc điều khoản/capability provider. Chỉ dùng media được cấp quyền; không tự chọn asset thương hiệu hoặc người thật.
- **Blocker trước implementation của provider:** người dùng chọn provider AI video/ảnh và model; xác nhận đăng ký/credential; ngưỡng chi phí và cách thanh toán; chấp nhận hay không việc gửi kịch bản/reference media ra ngoài máy; cùng retention region và điều kiện dùng kết quả. Có thể xây UI và hợp đồng provider trung lập trước, nhưng không thể xác nhận generation thật hoặc giá khi các điểm này chưa quyết định.
