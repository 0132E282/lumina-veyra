// Only events from the current connection attempt can change its UI state.
export function acceptsAttempt(current, incoming) {
  return typeof current === 'string' && current.length > 0 && incoming === current;
}
export function statusAfterStop(status, error, unconfirmed) {
  const starting = [
    'Đang tạo mã QR…',
    'Quét mã QR bằng Zalo',
    'Đã quét, chờ xác nhận',
    'Đang khôi phục kết nối…',
  ].includes(status);
  const message = unconfirmed
    ? 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.'
    : error || (starting ? 'Worker Zalo đã dừng. Kiểm tra Node.js và dependency rồi thử lại.' : null);
  return { status: message ? 'Kết nối thất bại' : 'Đã ngắt kết nối', error: message };
}
