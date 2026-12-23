# Thiết kế UX/UI Lumina Veyra

Thiết kế mới cho desktop Windows/macOS, tiếng Việt trước. Nguồn tham chiếu: [OpenClaw Personal](../docs/reference-assessment.md) cho luồng email/chat và [OpenCut](../system/video-pipeline.md) cho editor. Wireframe bên dưới mô tả luồng và hành vi; mockup giao diện minh họa được liên kết tại [DESIGN.md](../DESIGN.md). Đây là thiết kế đề xuất, chưa phải giao diện đã triển khai.

## 1. Navigation và bố cục

Rail/sidebar ứng dụng giữ các mục **Tổng quan · Hộp thư · Danh bạ · Media · Video · Nội dung · Lịch đăng · Tự động hóa · Tác vụ · Cài đặt**. AI Video nằm trong workspace project: từ **Video → Projects**, người dùng mở project rồi dùng Chat AI ở panel bên phải, sau sidebar ứng dụng. Panel này gắn với project hiện tại; không thay sidebar điều hướng ứng dụng. Video preview nằm giữa workspace, timeline ngay bên dưới; khu vực editor sau khi tạo lấy [mockup video editor](images/video-editor-mockup.png) làm nền tảng.

Không nhét timeline vào ô đọc chat. Editor mở workspace riêng trong cùng app, giữ đường quay lại project; render/publish jobs theo dõi chung. Mỗi account hiển thị loại: Gmail cá nhân, Messenger cá nhân, Facebook Page, Zalo OA…

## 2. Danh sách màn hình và hành vi

| ID / route đề xuất | Nội dung và primary action | Trạng thái/khôi phục cần có |
|---|---|---|
| UI-01 `/welcome` | Chọn thư mục dữ liệu, privacy, giải thích chạy nền; Bắt đầu | Không ghi được thư mục, vault bị khóa, thiếu native dependency |
| UI-02 `/overview` | Unread đã biết, nháp, lịch sắp tới, render đang chạy; Mở mục cần xử lý | Chưa account, nguồn stale, không giả đếm khi launcher-only |
| UI-03 `/accounts` | List account và capability, thêm/reconnect/disconnect | Authorizing, connected, degraded, unsupported, cần đăng nhập |
| UI-04 `/inbox` | Filter kênh/account/nhãn, list hội thoại, reading pane | Loading/empty/offline/stale/error; mở dịch vụ gốc khi chưa connector |
| UI-05 `/inbox/:conversationId` | Timeline tin, attachment, reply composer | Lịch sử một phần, tải thêm, pending/failed/unknown send |
| UI-06 `/compose/:draftId` | Account, to/cc/bcc, subject, body, files; Gửi | Draft save conflict, thiếu quyền, recipient invalid, account đổi |
| UI-07 `/contacts` | Danh bạ local, ghi chú, link identity được xác nhận | Trùng tên, unlinked, không tự gộp cross-platform |
| UI-08 `/search` | Query và filter email/chat/media/content | Indexing/lag, không kết quả, lỗi cú pháp được giải thích |
| UI-09 `/media` | Grid/list, import, preview, metadata, usage | Import/proxy pending, format lỗi, thiếu file, disk warning |
| UI-10 `/videos/projects` | Danh sách Projects, tạo/mở/duplicate project | Empty/loading/error, recover unsaved, engine version không tương thích |
| UI-10A `/videos/projects/:projectId` | Workspace project: video preview luôn ở vùng chính giữa màn hình cùng timeline; toàn bộ bước chuẩn bị video nằm trong Chat AI; sau khi tạo, mở editor riêng | Provider chưa cấu hình, lưu cục bộ thất bại, provider đang xử lý, batch một phần lỗi, hủy đang chờ |
| UI-11 `/videos/projects/:projectId/edit` | Assets/preview/inspector/timeline; Xuất video | Dirty/saved, media missing, unsupported operation, preview codec lỗi |
| UI-12 `/renders/:jobId` | Preset, tiến độ, log an toàn; Hủy/Mở output | Queued/running/cancel pending/failed/completed |
| UI-13 `/content/:postId` | Composer biến thể từng target, artifact, preview; Đặt lịch | Validation theo target, quyền thiếu, artifact cũ, chưa duyệt |
| UI-14 `/calendar` | Month/week/list, timezone, filter platform; Đổi lịch | Lịch local/native remote, missed, partial, cancel pending |
| UI-15 `/automations` | Rule trigger/action, dry-run, history; Bật rule | Disabled, vòng lặp, thiếu quyền, waiting review |
| UI-16 `/jobs` | Queue, attempt, target outcome; Thử lại/Đối soát | Unknown phải kiểm tra, partial publish, không retry target đã thành công |
| UI-17 `/settings` | Notifications/tray/privacy/storage/backup/update | Restore preview, credential cần login lại, cập nhật lỗi |

## 3. Wireframe hộp thư

```text
┌ Sidebar ────┬ Hội thoại ─────────┬ Nội dung ────────────┐
│ Hộp thư     │ Tìm trong hộp thư │ Gmail · tài khoản A  │
│ Tất cả      │ [Kênh][Unread]    │ Tiêu đề / người gửi  │
│ Gmail A     │ Người gửi · giờ   │ Nội dung đã sanitize │
│ Zalo B      │ Trích đoạn        │ [Tải attachment]     │
│ Messenger C │ Nhãn · account    │                      │
│ + Kết nối   │                   │ Nháp trả lời         │
│             │                   │ [Đính kèm] [Gửi]     │
└─────────────┴───────────────────┴──────────────────────┘
  Offline / lần sync cuối                    Tác vụ (2)
```

Tài khoản gửi luôn xuất hiện gần nút Gửi. “Enter gửi” tùy chọn cho chat; email không gửi do Enter trong body. Tin `unknown` ghi “Chưa xác định đã gửi — kiểm tra trước khi thử lại”, không hiển thị dấu tick thành công.

Không đồng nhất xóa local với xóa remote. Menu diễn đạt “Ẩn trong Veyra”, “Chuyển vào thùng rác trên Gmail” hoặc hành vi thật. Bulk action mô tả số mục và account scope.

## 4. AI Video: workspace project với Chat AI bên phải

Video preview luôn ở giữa màn hình chính và timeline nằm bên dưới; mọi bước chuẩn bị video nằm trong Chat AI bên phải, không lặp lại thành các panel thiết lập ở vùng giữa. Luồng đầy đủ cần provider AI và OpenCut adapter đã cấu hình/kiểm chứng. Trong shell hiện tại chưa có tích hợp tạo kịch bản/storyboard/video: chỉ hiển thị dữ liệu người dùng đã nhập/tải lên và trạng thái chờ cấu hình; không dùng nội dung mẫu để giả phản hồi AI, storyboard, frame hay video.

### Luồng

1. Người dùng vào **Video → Projects**, chọn project đã có hoặc tạo project mới. Workspace giữ sidebar app; panel **Chat AI** mở bên phải vùng preview/timeline.
2. Trong chat, người dùng mô tả nội dung video, chọn **loại video** (ví dụ *Kể chuyện*, *Review sản phẩm*) và **thời lượng**. Mô tả dài hơn 1.000 ký tự được gửi dưới dạng tệp đính kèm; chat luôn có nút tải tệp để người dùng chủ động gửi tài liệu.
3. AI đề xuất kịch bản dựa trên nội dung, loại video và thời lượng. Người dùng đọc, chọn một kịch bản và có thể yêu cầu sửa trước khi tiếp tục. Chưa có provider thì vẫn cho nhập/lưu nội dung cục bộ, đồng thời chỉ rõ chưa có feedback AI.
4. Từ kịch bản được chọn, AI đề xuất **nhân vật**, **bối cảnh** và **hoạt động** trong chat. Người dùng duyệt/chỉnh đề xuất, tải ảnh tham chiếu lên rồi tự gán ảnh cho đúng vai trò; hiển thị tên, loại, thumbnail và trạng thái import.
5. Dựa trên kịch bản và ảnh tham chiếu đã duyệt, AI đề xuất storyboard/khung hình trong chat. Người dùng chọn hoặc chỉnh các khung hình sẽ xuất. Chỉ hiển thị lựa chọn/kết quả do người dùng nhập hoặc provider trả về thật.
6. Người dùng có thể nhập lời đọc từ kịch bản và nghe mẫu giọng Thùy Tiên cục bộ. Gọi EverAI chỉ khi API key được cấu hình an toàn trong backend, xác nhận chi phí/credit trước mỗi request, và chỉ báo hoàn tất khi API trả audio thật. Mã giọng `vi_female_thuytien_mn` chưa được xác minh trong bảng voice API; lỗi provider phải hiển thị là lỗi, không thay bằng mẫu thành kết quả.
7. Trước khi tạo video, tóm tắt loại video, thời lượng, kịch bản, ảnh tham chiếu và khung hình được chọn. Người dùng chủ động bấm **Bắt đầu tạo**; không khởi chạy khi chỉ đang cấu hình. Nếu provider tính phí, hiển thị chi phí/credit có sẵn và yêu cầu xác nhận.
8. Với provider đã cấu hình, mỗi đầu ra hiển thị trạng thái riêng (chờ tạo, đang tạo, sẵn sàng, lỗi, hủy đang chờ, đã hủy). Batch một phần vẫn giữ các kết quả thành công và nêu số đầu ra lỗi. Khi hoàn tất, người dùng xem preview/bản dựng nháp và chọn **Mở trong editor**; không tự xuất hoặc đăng.
9. Màn hình chỉnh sửa sau khi tạo giữ workspace riêng theo [mockup video editor](images/video-editor-mockup.png): media, preview, thuộc tính và timeline. Chat dùng cho bước chuẩn bị nội dung, không thay thế bố cục chỉnh sửa này. Chỉ bật thao tác khi editor adapter đã xác minh hỗ trợ; adapter OpenCut thực tế vẫn đang chờ tích hợp/kiểm chứng.

### Wireframe desktop

```text
┌ Sidebar app ─┬ Video preview + timeline (giữa) ─┬ Chat AI ────────────────┐
│ Video       │ Video preview · controls          │ Loại video · thời lượng│
│ Projects    │                                    │ Brief · kịch bản → chọn│
│ ...         │                                    │ Nhân vật · cảnh · hoạt động│
│             │                                    │ Tải ảnh · chọn storyboard│
│             │ Timeline                           │ Tóm tắt · [Bắt đầu tạo]│
└─────────────┴────────────────────────────────────┴────────────────────────┘

Toàn bộ cấu hình sáng tạo và lựa chọn storyboard được thực hiện trong chat; không lặp lại các khối kịch bản/nhân vật/bối cảnh/storyboard trong vùng giữa. Video preview luôn nằm giữa màn hình chính, timeline ở ngay bên dưới. Sau khi tạo xong, **Mở editor** chuyển sang màn hình chỉnh sửa riêng, giữ nguyên bố cục media/preview/thuộc tính/timeline hiện có.
```

Khi chưa cấu hình provider, chat hiển thị trạng thái kết nối và vẫn giữ nội dung đã nhập; editor hiển thị project, nội dung người dùng tải/chọn và empty state cho phần AI chưa chạy. Không điền sẵn transcript, tên nhân vật, số cảnh, frame hay thumbnail giả. Chat giữ lịch sử project; phản hồi AI và storyboard chỉ xuất hiện sau phản hồi provider thật. Giai đoạn chuẩn bị đi theo kịch bản → assets → storyboard trong chat; sau khi tạo, editor riêng giữ bố cục media/preview/inspector/timeline từ mockup video editor.

### Tiêu chí chấp nhận

- Chat AI nằm bên phải vùng preview/timeline và gắn với project đang mở; sidebar app vẫn là điều hướng ngoài cùng bên trái.
- Người dùng chọn loại video và thời lượng trước khi yêu cầu kịch bản; kịch bản đề xuất phải dựa trên mô tả và lựa chọn này.
- Mô tả trên 1.000 ký tự được lưu cục bộ thành tệp `.txt` đính kèm; tệp và brief không rời thiết bị khi chưa có provider được cấu hình.
- Tất cả các bước từ loại/thời lượng, chọn kịch bản, duyệt nhân vật/bối cảnh/hoạt động, tải ảnh đến chọn khung hình diễn ra trong chat; vùng giữa không có panel cấu hình trùng lặp.
- Tóm tắt toàn bộ cấu hình trước **Bắt đầu tạo**; chỉ thao tác này mới khởi chạy tạo video. **Mở editor** sau đó giữ nguyên workspace chỉnh sửa hiện tại.
- Loại video, thời lượng và số lượng đầu ra có nhãn riêng; tóm tắt cấu hình trước thao tác tạo.
- Không hiển thị phản hồi AI, frame, clip, tiến độ hoặc trạng thái thành công giả khi chưa có provider/job thật.
- Lỗi import/lưu, provider, hoặc từng output được báo tại đúng phần và không xóa nội dung đã nhập; batch một phần vẫn giữ kết quả thành công.
- Bàn phím và focus đi qua chat, upload, storyboard và batch controls; dưới 1024px dùng tab hoặc drawer có nhãn rõ, không làm mất nội dung chưa lưu.

### Project list và batch states

- **Projects** liệt kê project AI và project editor với trạng thái *Nháp · Chờ cấu hình AI · Đang tạo · Cần xem lại · Sẵn sàng chỉnh sửa · Đã xuất · Lỗi*. Mở project khôi phục đúng prompt, chat, thiết lập, batch và revision đã lưu; không có kết quả AI khi chưa nhận dữ liệu thật.
- Sau khi tạo batch, hiển thị từng biến thể/clip với trạng thái *Chờ tạo · Đang tạo · Sẵn sàng xem · Đã duyệt · Thất bại · Đã hủy*. Tiến độ tổng không che số mục thất bại. Hủy hiển thị *Đang yêu cầu hủy* đến khi provider/worker xác nhận.
- Tạo lại có thể phát sinh chi phí. Trước khi xác nhận, hiển thị số clip sẽ chạy và dự toán nếu có; nếu API không cung cấp giá, ghi rõ chưa có ước tính từ nhà cung cấp.
- Ghép chỉ dùng clip đã sẵn sàng theo thứ tự storyboard; cho người dùng chọn clip và xem lại cảnh bị bỏ qua. Output là revision nháp, không phải file đã duyệt đăng.
- TikTok là preset 9:16/metadata để chuẩn bị video. Đăng/lên lịch TikTok chỉ hiện khi connector và quyền tài khoản đã được xác minh; nếu chưa thì hướng dẫn xuất file và đăng thủ công.

### Responsive và accessibility cho AI Video

- Từ 1280px giữ sidebar ứng dụng, chat project bên trái và khu editor bên phải. Chat có thể thu gọn; nút mở lại có tên truy cập được và khi đóng trả focus về trigger.
- 1024–1279px thu sidebar ứng dụng theo quy ước hiện tại và chuyển chat thành drawer bên trái editor. Dưới 1024px dùng tab **Editor · Chat** thay vì ép các vùng; không mất trạng thái prompt hay project.
- Tỉ lệ, thời lượng phút, số đầu ra và media tham chiếu có label và validation gắn trường. Chat hỗ trợ bàn phím, focus visible và không chiếm phím tắt khi con trỏ đang nhập.
- Batch progress được thông báo theo thay đổi trạng thái/tóm tắt, không đọc liên tục từng phần trăm. Có trạng thái cancel pending và lỗi có thể thử lại.
- Chỉ provider-backed response thật mới xuất hiện như kết quả AI. Clip/script chưa duyệt không tự thay timeline đã chỉnh, không tự xuất và không tự đăng.

## 5. Wireframe editor OpenCut

```text
┌ Dự án: Video giới thiệu ─ Đã lưu ─ [Xuất video] ──────┐
│ Media / Text / Audio │ Preview        │ Thuộc tính    │
│ [Nhập media]         │ canvas 9:16    │ clip/text     │
│ Clip A  Clip B       │                │ crop, volume  │
│ Nhạc  Phụ đề         │ [Play] timecode│ font, màu     │
├──────────────────────┴────────────────┴───────────────┤
│ Undo Redo Split Snap       Zoom  ──●────              │
│ Thước thời gian            playhead                   │
│ Text   [Tiêu đề]                                      │
│ Video  [Clip A] [Clip B]                              │
│ Audio  [Nhạc nền────────────────────]                 │
│ Caption[Phụ đề 1] [Phụ đề 2]                           │
└──────────────────────────────────────────────────────┘
```

Giữ pattern workspace editor của OpenCut; các panel và thao tác tách phụ thuộc shell qua adapter. Feature bị thiếu có explanation, không bấm không phản hồi. Crop/trim hiển thị frame/timecode; delete clip có Undo. Xóa file media thật cần phân biệt với xóa instance trên timeline.

Export modal: preset, size/FPS/codec khả dụng, output location, estimated disk và artifact revision. Render nền có thể quay về hộp thư. Sau export thành công có “Dùng cho bài đăng”, không tự đăng chỉ do bấm Xuất.

## 6. Wireframe nội dung và lịch

```text
┌ Bài đăng ─ [Lưu nháp] ─ [Xem trước và đặt lịch] ──────┐
│ Artifact: render-v3.mp4 · project revision 12          │
│ [YouTube A] [Facebook Page B] [Instagram C]            │
│ Tiêu đề / mô tả / hashtag / cover theo từng tab        │
│ Privacy / người xem / field bắt buộc theo nền tảng     │
│ Thời gian: 20:00  ·  Asia/Ho_Chi_Minh                  │
│ Chạy từ máy này / lịch đã lưu trên nền tảng            │
│ Preview target     Validation và điều kiện thực thi   │
└──────────────────────────────────────────────────────┘
```

Xem trước xác nhận target account, phiên bản media, nội dung, giờ và execution mode. “Đặt lịch tự động” là hành động duyệt cụ thể cho snapshot đó; đến giờ scheduler thực thi mà không hỏi lại mỗi lần. Sửa nội dung/media/đích/giờ tạo revision mới và yêu cầu duyệt lịch mới.

Lịch local ghi rõ “Cần app chạy và máy thức”. Native remote chưa submit xong không gắn nhãn chạy khi máy tắt. Mất lịch do ngủ máy mặc định `needs_review`; người dùng có thể chọn chính sách bỏ qua/đăng muộn với khoảng trễ cụ thể khi đặt lịch.

Kết quả đa đích hiện riêng: “YouTube đã đăng”, “Page chờ đăng nhập”, “TikTok cần hoàn tất thủ công”. Không dùng một badge “Thành công” che lỗi từng đích. Calendar drag chỉ reschedule khi user hoàn tất thao tác và xác nhận giờ mới; có undo trước dispatch.

## 7. Ngôn ngữ và design tokens

Hướng UI utilitarian, nền ấm nhẹ, typography hệ thống hỗ trợ tiếng Việt; mật độ đủ xử lý inbox/editor. Không dùng bố cục landing page, hero hoặc animation trì hoãn danh sách. Editor có dark canvas tùy chọn; trạng thái và token semantic thống nhất với shell.

| Token | Light đề xuất | Dark đề xuất |
|---|---|---|
| canvas | #F7F6F3 | #181A1B |
| surface | #FFFFFF | #222527 |
| text | #24272A | #F3F4F5 |
| text-muted | #61676D | #B6BDC4 |
| border | #D7DADD | #4A5056 |
| action | #24272A | #F3F4F5 |
| focus | #235FC7 | #8AB4FF |
| success | #27603B | #8ED3A3 |
| warning | #805300 | #E6C16A |
| danger | #A52A32 | #FF9CA2 |

Font: system UI stack, không phụ thuộc download font cho app; canvas text font cần đóng gói/license riêng và version. Spacing 4/8/12/16/24/32, control 36–40px desktop và vùng thao tác quan trọng tối thiểu 44px; radius 6–10px. Màu chỉ bổ trợ, mọi trạng thái có chữ/icon.

## 8. Responsive, keyboard và accessibility

- Workspace tối ưu từ 1280px; minimum đề xuất 1024×720. 1024–1279px thu sidebar và đưa inspector vào drawer; inbox có thể chuyển list → detail. Zoom OS 200% vẫn truy cập được action bằng scroll/navigation, không cắt modal.
- Focus visible; dialog giữ focus và trả về trigger; label/error gắn input. Tooltip không là nơi duy nhất chứa thông tin bắt buộc.
- Mục tiêu contrast WCAG AA cho text/controls; phải đo thực tế, chưa coi bảng token là bằng chứng đạt.
- Phím tắt Ctrl/Cmd+K tìm/lệnh, Ctrl/Cmd+S lưu, Ctrl/Cmd+Z undo; editor Space play, split có shortcut riêng sau kiểm xung đột. Không bắt phím khi đang nhập text.
- Timeline có alternative keyboard/list cho select/move/trim, thông báo vị trí/thời lượng; drag không là cách duy nhất.
- Progress thông báo có throttle, không đọc từng frame; reduced motion, không animation nền liên tục.
- Notification preview mặc định ẩn khi app lock; cài đặt có thể tắt âm, chọn account và giờ yên lặng.

## 9. Tiêu chí handoff

Đủ loading/empty/error/offline/stale/no-permission/conflict/cancel-pending/unknown cho các màn hình có liên quan. Chưa connector phải có fallback trung thực. Editor save/reopen và export cùng một project revision. Lịch có account/media/timezone/execution-mode rõ ràng. Kiểm keyboard, tiếng Việt và scale trên cả hai OS trước phát hành; ca kiểm trong [testcases](../docs/repo/acceptance-testcases.md).
