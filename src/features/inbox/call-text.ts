const technicalId = /^[a-z][A-Za-z0-9_]*$/;

// "📞 <nhãn>[ · <phụ>]"; dữ liệu cũ có thể bắt đầu bằng định danh kỹ thuật như "sendBubbleMessage".
// Chỉ suy ra loại/hướng/thời lượng khi chuỗi có nói rõ; không bịa phần còn thiếu.
export function parseCall(text: string) {
  if (!text.startsWith('📞 ')) return null;
  const parts = text
    .slice(3)
    .split(' · ')
    .map((part) => part.trim())
    .filter((part) => part && !technicalId.test(part));
  const all = parts.join(' · ');
  const missed = /nhỡ|bỏ lỡ/i.test(all);
  const video = /video/i.test(all);
  const hasKind = /thoại|video/i.test(all);
  const direction: 'in' | 'out' | null = /(?:^|\s)đi(?=\s|$)/i.test(all) ? 'out' : /(?:^|\s)đến(?=\s|$)/i.test(all) ? 'in' : null;
  const duration = parts.map((part) => part.match(/\d+\s*phút(?:\s*\d+\s*giây)?|\d+\s*giây/i)?.[0]).find(Boolean);
  const kindLabel = video ? 'Cuộc gọi video' : 'Cuộc gọi thoại';
  const title = missed
    ? /bỏ lỡ|bạn bị nhỡ/i.test(all)
      ? 'Bạn bị nhỡ'
      : 'Cuộc gọi nhỡ'
    : hasKind
      ? `${kindLabel}${direction === 'out' ? ' đi' : direction === 'in' ? ' đến' : ''}`
      : parts[0] || 'Cuộc gọi';
  const detail = duration ?? (missed ? (hasKind ? kindLabel : '') : parts.slice(1).join(' · '));
  return { title, detail, missed, video, direction };
}

// Chuỗi gọn cho danh sách/thông báo/tìm kiếm; chuỗi không phải cuộc gọi giữ nguyên.
export function cleanCallText(text: string): string {
  const call = parseCall(text);
  if (!call) return text;
  return `📞 ${call.title}${call.detail ? ` · ${call.detail}` : ''}`;
}
