/** Mức của một nút khi trợ lý dùng tài khoản của nó: không bao giờ bấm, phải hỏi, hoặc bấm được. */
export function guardClick(label: string): 'never' | 'ask' | 'free' {
  const text = label.normalize('NFC').toLowerCase();
  if (/mua ngay|mua hàng|đặt hàng|đặt đơn|đặt mua|thanh toán|xác nhận|checkout|buy now|\bpay\b|place order/.test(text))
    return 'never';
  return /thêm vào giỏ|bỏ vào giỏ|add to cart/.test(text) ? 'ask' : 'free';
}

/** Khi người dùng bấm “Đặt luôn”: đi tới trang đặt thì được, tạo đơn phải hỏi, trả tiền thì không bao giờ. */
export function guardOrder(label: string): 'never' | 'ask' | 'free' {
  const text = label.normalize('NFC').toLowerCase();
  if (/thanh toán ngay|\bpay\b/.test(text)) return 'never';
  return /đặt hàng|đặt đơn|đặt mua|place order|xác nhận/.test(text) ? 'ask' : 'free';
}
