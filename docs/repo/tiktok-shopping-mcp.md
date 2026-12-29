# Nghiệm thu tìm và so sánh sản phẩm TikTok

Các mã dưới đây tham chiếu đến [kế hoạch TikTok và TikTok Shop](../plans/tiktok-tiktokshop-app-mcp-shopping-20261229.json). Phạm vi hiện tại trả liên kết tìm kiếm khi chọn hồ sơ TikTok hoặc TikTok Shop. Năm ca dưới đây là nghiệm thu toàn luồng với hai tài khoản thử nghiệm đã đăng nhập, hiện chưa chạy trọn ca. Kết quả kiểm tra cục bộ được ghi riêng bên dưới.

| Ca và tiêu chí | Thao tác | Kết quả mong đợi |
|---|---|---|
| TST-001 · AC-001 | Yêu cầu chat tìm một sản phẩm trên TikTok, sau đó trên TikTok Shop. Chọn hồ sơ rồi mở liên kết tìm kiếm. Khi tính năng đọc sản phẩm được xác minh và bật, so sánh hai mục có thật và lặp lại với trang thiếu giá hoặc thiếu sản phẩm. | Ở chế độ chỉ liên kết, sàn, tài khoản và từ khóa khớp lần tìm, danh sách sản phẩm rỗng. Khi bật đọc sản phẩm, sàn, hồ sơ và thời điểm quan sát khớp lần tìm. Tên, liên kết và giá khớp trang nguồn. Giá thiếu hiển thị chưa rõ. Nếu trang thiếu sản phẩm có thể xác minh, người dùng nhận liên kết tìm kiếm hoặc trạng thái lỗi phù hợp. |
| TST-002 · AC-002 | Yêu cầu tìm mua một món, so sánh rồi mở kết quả trong hồ sơ đang chọn. Quan sát thao tác trình duyệt và đối chiếu giỏ hàng, đơn hàng trước và sau. | Lumina chỉ mở hoặc đọc trang. Giỏ hàng, đơn hàng, địa chỉ và phương thức thanh toán vẫn như trước khi chạy. |
| TST-003 · AC-003 | Chuẩn bị A và B cùng đăng nhập. Tìm khi chưa chọn hồ sơ, sau đó chọn A rồi B. Mở đồng thời cùng hồ sơ từ hai tiến trình. Thử gọi lệnh với ID thiếu hoặc sai định dạng. | Khi có nhiều lựa chọn, tìm kiếm chờ người dùng chọn. Yêu cầu dùng đúng ID, kết quả cũ của A được bỏ khi đổi sang B. Chỉ một tiến trình điều khiển cùng một hồ sơ. CLI từ chối ID sai. |
| TST-004 · AC-004 | Mở hồ sơ cũ lưu từ bản trước, đăng nhập và xác nhận A, khởi động lại Lumina. Đăng xuất A rồi kiểm tra B và danh sách tài khoản. | Hồ sơ cũ yêu cầu xác nhận trong trình duyệt MCP. Sau khởi động lại dùng đúng phiên đã xác nhận. Đăng xuất A xóa phiên cục bộ của A và giữ cả hai hàng tài khoản cùng phiên B. |
| TST-005 · AC-005 | Dùng dữ liệu thử gồm tên, giá, liên kết sản phẩm hợp lệ, liên kết HTTP hoặc khác miền và trường phụ có giá trị nhận diện giả. Đối chiếu kết quả IPC, thông tin hiển thị và dữ liệu đưa vào prompt nếu có. | Chỉ dữ liệu sản phẩm được phép và thông tin nguồn đi qua IPC. Cookie, token, header, body thô và liên kết không hợp lệ bị loại. |

Khi chạy, chỉ lưu bằng chứng đã ẩn thông tin cá nhân. Không ghi lại dữ liệu xác thực của tài khoản.

## Kiểm tra CLI cục bộ ngày 29/12/2026

Môi trường macOS, CLI debug chạy qua stdin bằng hai tiến trình `lumina serve`. Hai ID giả gồm 32 ký tự `a` và 32 ký tự `b` nằm trong thư mục tạm. Tiến trình MCP giả lập ghi nhận thao tác trình duyệt. Thư mục hồ sơ thử được dọn khi mỗi lượt chạy kết thúc.

- **TST-001, TST-002, TST-005** · Yêu cầu 9 và 10 tìm từ khóa `ao` trên từng sàn. CLI trả đúng URL, accountId, nguồn `search-link` và danh sách rỗng. Số lần gọi MCP trong hai yêu cầu bằng 0.
- **TST-003** · Yêu cầu 1–2 từ chối ID thiếu và ID sai. Yêu cầu 4–6 mở A, từ chối tiến trình thứ hai mở A, rồi mở B trong lúc A vẫn đang mở.
- **TST-004** · Yêu cầu 7 xóa thư mục hồ sơ TikTok A. Tệp dấu trong TikTok B và TikTok Shop A vẫn còn. Yêu cầu 8 từ chối đăng xuất hồ sơ mua sắm theo tài khoản trên Shopee.
- **TST-005** · Yêu cầu 3 từ chối mở liên kết khác miền. Bộ unit test `app_mcp::tests` đạt 6/6, gồm kiểm tra liên kết, chuẩn hóa dữ liệu, định danh theo tài khoản và kết quả chỉ chứa liên kết tìm kiếm.

Có 7/10 yêu cầu IPC đạt trước khi sửa và 10/10 đạt sau khi sửa. [Bằng chứng trước khi sửa](../../.agents/storage/tiktok-shopping-qa/before.json) · [Bằng chứng sau khi sửa](../../.agents/storage/tiktok-shopping-qa/after.json)

Kiểm tra này chưa xác nhận đăng nhập thật, dữ liệu sản phẩm, giỏ hàng hay so sánh giá trên TikTok. Phần đọc và so sánh sản phẩm chờ bằng chứng tương thích theo sàn từ tài khoản thử nghiệm được phép.
