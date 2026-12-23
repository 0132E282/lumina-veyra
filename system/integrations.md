# Thiết kế tích hợp dịch vụ

Kiểm tra tài liệu công khai ngày **2026-12-12**; chưa đăng nhập tài khoản hay chạy provider API. “Có API” không đồng nghĩa Veyra đã có connector. Mọi connector ở workspace này còn là kế hoạch.

## 1. Ma trận khả năng và hướng triển khai

| Dịch vụ/loại tài khoản | Nguồn/khả năng đã xác định | Hướng Veyra | Gate trước phát hành |
|---|---|---|---|
| Gmail cá nhân | API email và OAuth; sync history | Official, MVP email | OAuth app/scopes; read/reply/attachments thật |
| Outlook cá nhân | Graph messages/delta theo folder | Official, sau Gmail | Loại account, consent, delta/move semantics |
| Messenger cá nhân | Reference có browser automation; không phải Messenger Platform | Experimental process; fallback mở dịch vụ gốc | Login, E2EE/history, read/send, session expiry, isolation thật |
| Zalo cá nhân | Reference dùng OpenClaw `zalouser` CLI/hooks | Spike bridge trước, adapter độc lập nếu khả thi | Không hứa toàn lịch sử; multi-account và reconnect thật |
| WhatsApp cá nhân | Chưa có connector được kiểm chứng trong nguồn tham chiếu | Spike riêng, ưu tiên linked-device phù hợp nếu khả thi | Auth, E2EE, lịch sử, logout, maintenance/license của dependency |
| Messenger Page / Instagram messaging | API chính thức cho loại tài khoản tương ứng | Extension riêng, không thay chat cá nhân | Quyền Page/professional, review, delivery window/webhook |
| Zalo OA | OpenAPI thuộc sản phẩm OA | Extension OA riêng | App/OA authorization, endpoint/gói hiện hành |
| WhatsApp Business Platform | Cloud API là sản phẩm business, inbound dựa webhook | Extension business riêng | Business account, quyền, webhook receiver online |
| YouTube | Video upload API; scheduling có điều kiện theo resource | Publisher đề xuất đầu tiên | OAuth, quota/account restrictions, status poll, upload resume |
| Facebook Page | Pages API tạo/đặt lịch post của Page | Publisher chính thức | Quyền đăng, media type, phiên bản API và lịch hỗ trợ |
| Instagram professional | Content Publishing cho tài khoản professional | Publisher chính thức sau spike | Login flow, media transfer, container processing và URL nếu cần |
| TikTok | Direct Post có review/UX và điều kiện intended-use | Conditional; hỗ trợ chuẩn bị/export thủ công trước | Đánh giá mô hình personal tool có đủ điều kiện hay không |
| Facebook profile / Zalo nhật ký cá nhân | Chưa xác minh đường API đăng chính thức đáp ứng yêu cầu | Draft/export + mở dịch vụ gốc; nghiên cứu riêng | Không tự thay bằng Page/OA, không hứa auto-post |

## 2. Email

Gmail: initial backfill giới hạn đề xuất 30 ngày, body/attachment tải theo nhu cầu, hiển thị coverage. Lưu history cursor; history hết hạn có thể trả 404 và cần full sync lại theo chính sách có giới hạn, không xóa cache chỉ vì reset cursor. [Gmail sync](https://developers.google.com/workspace/gmail/api/guides/sync).

Outlook: delta query là theo folder; lưu URL/cursor opaque từng scope. Theo dõi move/deleted, folder hierarchy và identity thích hợp; xác minh lựa chọn stable ID trước implementation. [Graph message delta](https://learn.microsoft.com/en-us/graph/delta-query-messages).

Gmail label, Graph folder, local “đã xử lý”, mute/block trong Veyra là các khái niệm khác nhau. UI không gọi “đã chặn trên nền tảng” nếu chỉ là local mute. Gửi/reply cần đúng account, recipients, threading metadata, định dạng MIME và attachment; scope chỉ đọc không hiện gửi khả dụng. Refresh credential theo account single-flight.

## 3. Chat cá nhân

Mỗi provider có hai đường UX: connector in-app khi đã qua kiểm chứng hoặc nút mở ứng dụng/trang chính thức. Fallback không sinh unread giả và không hiển thị “đồng bộ thành công”.

Messenger Platform mô tả giao tiếp giữa người dùng với Facebook Page hoặc Instagram professional; không dùng đó làm bằng chứng truy cập hộp Messenger cá nhân. [Meta Messenger overview](https://developers.facebook.com/documentation/business-messaging/messenger-platform/overview).

Source browser của reference là bằng chứng có code, chưa chứng minh hoạt động đúng với account hiện tại. Spike cần tính đến E2EE unlock do người dùng thao tác, session hết hạn, lịch sử không đầy đủ, provider đổi DOM và hành vi account challenge. Không bypass cơ chế đăng nhập hoặc hạ mức bảo vệ tài khoản. Cấp session riêng cho từng worker; không expose cookie qua UI/log.

Zalo: local history chỉ bao gồm phạm vi connector nhận được, có trường `coverage`; không giả backfill đầy đủ. Không giữ runtime Node/OpenClaw làm dependency ngầm: nếu dùng bridge thì onboarding phải kiểm tra và giải thích rõ; thiếu bridge vẫn dùng email/editor/publishing độc lập.

WhatsApp: linked-device/personal connector là mục nghiên cứu, chưa chốt thư viện hoặc giao thức. Business Cloud API không đồng nghĩa truy cập toàn bộ chat tài khoản cá nhân. [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform). Các dependency unofficial phải được đánh giá license, bảo trì, account behavior và bảo mật trước quyết định.

## 4. Publisher

Mỗi target lưu account, destination, content revision, artifact hash, privacy, metadata và execution mode riêng. Thực hiện validate theo capability mới nhất trước upload và trước commit publish. Kết quả API chấp nhận upload chưa đồng nghĩa bài đã công khai.

- YouTube: upload qua [videos.insert](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert); scheduling theo [`status.publishAt`](https://developers.google.com/youtube/data/reference/rest/v3/videos). Không hardcode quota/giới hạn từ trí nhớ. Chỉ đánh dấu native scheduled sau khi remote xác nhận.
- Facebook Page: [Pages posts](https://developers.facebook.com/documentation/pages-api/posts) áp dụng cho Page. Lịch native tùy loại nội dung và giới hạn hiện hành; kiểm read-after-write, không suy video/reel giống text feed.
- Instagram: [Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) áp dụng professional accounts. Một số flow cần media URL server truy cập được; không gửi `file://` hoặc localhost URL. Chọn resumable upload nếu flow hỗ trợ; nếu cần hosting ngoài máy phải có cấu hình người dùng và TTL phù hợp. Chưa tự tạo cloud bucket.
- TikTok: [Direct Post](https://developers.tiktok.com/docs/en/content-posting-api-get-started) giới hạn client chưa audit. [Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) loại trừ intended-use dạng công cụ nội bộ chỉ upload vào tài khoản mình/nhóm quản lý. Vì Veyra là app cá nhân, đây là **gate về tính phù hợp sản phẩm**, không chỉ thiếu một scope. MVP có export + metadata + mở TikTok; không hứa auto-post public. Chỉ mở implementation Direct Post khi xác minh mô hình được chấp nhận; phải giữ creator info, privacy choices và consent theo quy định.
- Zalo OA: [tổng quan OA](https://docs.zaloplatforms.com/docs/OA/bat-dau/kham-pha) tách sản phẩm OA với tài khoản cá nhân. Article API có tài liệu nhưng version/gói/quyền cần xác minh trước làm publisher; không coi OA article là đăng nhật ký cá nhân.

Nếu provider đã nhận media nhưng publish timeout: query remote state trước khi retry. Nếu không có endpoint/search chứng minh kết quả, giữ `needs_review`, đưa link kiểm tra; không dùng “chắc chưa đăng” làm cơ sở đăng lại.

## 5. Webhook và môi trường local

Desktop chỉ có localhost không nhận webhook Internet trực tiếp. MVP email dùng sync/poll phù hợp; chat personal theo cơ chế connector. Với business webhook extension, receiver HTTPS online là thành phần tùy chọn riêng: verify signature/challenge, chống replay, dedup event, durable retention và authenticated outbound pull về desktop.

Không thể hứa end-to-end encrypted relay cho webhook mà provider đã gửi plaintext tới receiver. Privacy của relay, dữ liệu transit/storage và thời gian lưu phải được mô tả trước khi bật. Không mở port router/tunnel trong công việc hiện tại.

## 6. Capability và release gate

Vòng đời connector: `research → prototype → verified_test_account → experimental → supported`; `unsupported` là kết quả hợp lệ nhưng không được tính đạt yêu cầu tích hợp sâu. Mỗi gate ghi commit/version, OS, account kind, test fixture, thao tác thật và giới hạn đã biết.

Capability không được suy từ tên provider hoặc bool đã có session. Mỗi action trả reason khi unavailable, ví dụ chưa review OAuth, thiếu quyền gửi, không hỗ trợ lịch sử, đang khóa vault hoặc chưa verified trên OS hiện tại.

Tài khoản cá nhân có trong roadmap đầy đủ; việc chưa vượt gate phải xuất hiện trong trạng thái task và UI, không dùng mock list để nghiệm thu thật.
