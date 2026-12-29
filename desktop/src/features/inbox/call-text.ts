const technicalId = /^[a-z][A-Za-z0-9_]*$/;

function directionOf(text: string): 'in' | 'out' | null {
  if (/(?:^|\s)đi(?=\s|$)/i.test(text)) return 'out';
  if (/(?:^|\s)đến(?=\s|$)/i.test(text)) return 'in';
  return null;
}

function callDuration(parts: string[]) {
  for (const part of parts) {
    const match = part.match(/\d+\s*phút(?:\s*\d+\s*giây)?|\d+\s*giây/i);
    if (match) return match[0];
  }
  return null;
}

function callTitle(
  text: string,
  first: string,
  missed: boolean,
  kind: string,
  direction: ReturnType<typeof directionOf>,
) {
  if (missed) return /bỏ lỡ|bạn bị nhỡ/i.test(text) ? 'Bạn bị nhỡ' : 'Cuộc gọi nhỡ';
  if (!kind) return first || 'Cuộc gọi';
  const suffix = { in: ' đến', out: ' đi' };
  return kind + (direction ? suffix[direction] : '');
}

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
  const direction = directionOf(all);
  const duration = callDuration(parts);
  const kind = hasKind ? (video ? 'Cuộc gọi video' : 'Cuộc gọi thoại') : '';
  const title = callTitle(all, parts[0] ?? '', missed, kind, direction);
  const detail = duration ?? (missed ? kind : parts.slice(1).join(' · '));
  return { title, detail, missed, video, direction };
}

// Chuỗi gọn cho danh sách/thông báo/tìm kiếm; chuỗi không phải cuộc gọi giữ nguyên.
export function cleanCallText(text: string): string {
  const call = parseCall(text);
  if (!call) return text;
  return `📞 ${call.title}${call.detail ? ` · ${call.detail}` : ''}`;
}
