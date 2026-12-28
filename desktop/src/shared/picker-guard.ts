// Khi hộp chọn tệp của hệ điều hành mở, macOS để lại trạng thái "đang rê chuột" trên trang nên các thanh công cụ của tin nhắn
// (trả lời, tải về, thêm) vẫn hiện và lọt qua hộp chọn trong suốt. Đánh dấu `data-picking` trên <html> để CSS ẩn chúng
// cho tới khi chọn xong, hủy hoặc cửa sổ lấy lại tiêu điểm.
const root = document.documentElement;
let timer = 0;
function clear() {
  root.removeAttribute('data-picking');
  window.clearTimeout(timer);
}
document.addEventListener(
  'click',
  (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
    root.setAttribute('data-picking', '');
    window.clearTimeout(timer);
    timer = window.setTimeout(clear, 120_000);
    target.addEventListener('change', clear, { once: true });
    target.addEventListener('cancel', clear, { once: true });
  },
  true,
);
window.addEventListener('focus', () => window.setTimeout(clear, 150));
