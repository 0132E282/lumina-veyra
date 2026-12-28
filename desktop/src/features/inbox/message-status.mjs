// Status of an own message, derived only from platform data:
// - delivery: local send state ('sending' | 'failed' | 'preview') before Zalo confirms.
// - id: server message id returned by the platform once it accepts the message (a local UUID is not confirmation).
// - receipt: 'delivered' | 'seen' from platform receipt events. Reactions/replies are NOT treated as receipts.
const LOCAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = {
  sending: { label: 'Đang gửi…', icon: '', aria: 'Đang gửi, chưa có xác nhận' },
  failed: { label: 'Gửi lỗi', icon: '', aria: 'Gửi lỗi, chưa xác nhận gửi' },
  sent: { label: 'Đã gửi', icon: '✓', aria: 'Đã gửi' },
  delivered: { label: 'Đã nhận', icon: '✓✓', aria: 'Đã nhận, Zalo xác nhận đã giao tới người nhận' },
  seen: { label: 'Đã xem', icon: '✓✓', aria: 'Đã xem, người nhận đã xem tin nhắn' },
};

export function messageStatus({ delivery, id, receipt } = {}) {
  if (delivery === 'failed') return { state: 'failed', ...STATES.failed };
  if (delivery === 'sending' || (!delivery && (!id || LOCAL_ID.test(id))))
    return { state: 'sending', ...STATES.sending };
  if (delivery) return null;
  const state = receipt === 'seen' || receipt === 'delivered' ? receipt : 'sent';
  return { state, ...STATES[state] };
}
