# Quy tắc phát triển

## Giới hạn độ phức tạp của hàm

- Mỗi hàm có tối đa 5 lần rẽ nhánh và 3 vòng lặp. Tính cả điều kiện ba ngôi, điều kiện hiển thị trong JSX và các lượt duyệt tập hợp như `map`, `filter`, `reduce`.
- Áp dụng giới hạn cho cả Rust. Đếm từng điều kiện `if` / `else if` và từng nhánh chọn của `switch` / `match`. Tính thân callback hoặc closure như một hàm riêng. Trong Rust, chỉ tính `map` là vòng lặp khi nó duyệt tập hợp.
- Dùng object làm bảng tra khi nhiều trạng thái hoặc mã lỗi chỉ khác nhau ở nội dung hiển thị. Tránh chuỗi toán tử ba ngôi lồng nhau.
- Khi cần biểu diễn dữ liệu thiếu, dùng `null` hoặc giá trị mặc định phù hợp. Không khai báo, truyền hay trả về `undefined` tường minh.

## Quy tắc phát triển tính năng chat

- Dùng chung giao diện, vị trí thao tác và hành vi cho Zalo, Messenger, LinkedIn và các kênh chat mới. Mail dùng giao diện thư riêng.
- Triển khai tính năng mới trong thành phần chung của `src/features/inbox`. Mỗi kênh cung cấp dữ liệu và khả năng hỗ trợ qua bộ điều khiển của kênh.
- Chỉ ẩn thao tác phụ thuộc nền tảng khi kênh hoặc loại tài khoản không hỗ trợ. Kiểm tra khả năng thực tế như gọi điện, gửi tệp và biểu cảm. Không tạo nút giả. Giữ các tính năng cục bộ dùng chung khi xác định được tài khoản và hội thoại.
- Trong hội thoại, nút Hình nền chỉ nằm ở thanh bên Thông tin hội thoại. Khi đóng thanh bên hoặc mở cửa sổ chat nhỏ, giữ nền đã chọn và không đưa nút về tiêu đề.
- Kiểm tra khi mở và đóng thanh bên, chuyển kênh, chuyển tài khoản và chuyển hội thoại. Không dùng chung dữ liệu riêng của các tài khoản.

## Quyền AI đọc tin nhắn

- Quyền đọc theo tài khoản, hội thoại đặt riêng thì theo hội thoại. Tài khoản mặc định được đọc, không hỏi lại. Không đọc được cài đặt thì không cho đọc.
- Lumina AI lấy dữ liệu qua hàm truy vấn trong `features/chat/ai-read.ts`: chỉ gửi phần khớp, ghi rõ đã đọc gì. `@` dùng để đọc kỹ một hội thoại. Không đưa khóa hay token vào prompt.
- Có hai quyền: “Chỉ đọc” và “Đọc và nhắn tin”. Được đọc không có nghĩa AI được gửi tin.

## Phân biệt dữ liệu nền tảng và dữ liệu riêng của Lumina

- Ghi rõ nguồn và nơi lưu khi thêm tính năng. Tin nhắn, hồ sơ, trạng thái kết bạn và trạng thái đã đọc do nền tảng cung cấp đi qua bộ điều khiển của kênh. Chỉ cập nhật từ dữ liệu hoặc xác nhận của kênh.
- Lưu riêng tùy chọn của Lumina theo kênh, tài khoản và hội thoại. Nhãn, ghim, ghi chú, biệt danh, hình nền, bộ lọc và đánh dấu đã đọc trong app không sửa dữ liệu gốc. Dữ liệu mới từ kênh phải giữ nguyên các tùy chọn này.
- Thao tác hàng loạt chỉ áp dụng trong phạm vi đang chọn. Hiển thị rõ khi thao tác chỉ có hiệu lực trong Lumina. Tách việc gửi tin, mời khách hoặc ghi dữ liệu ra dịch vụ ngoài thành thao tác có chủ đích.
