// Chú thích đi kèm ảnh/tệp Zalo nằm trong `text` của tin; nhãn giữ chỗ và tên tệp không phải chú thích.
const PLACEHOLDERS = new Set([
  'Ảnh Zalo',
  'Tệp Zalo',
  '[Ảnh]',
  '[Ảnh Zalo chưa được hỗ trợ]',
  '[Ảnh động Zalo chưa được hỗ trợ]',
  '[Tệp Zalo chưa được hỗ trợ]',
  '[Nhãn dán]',
  'Ảnh động.gif',
  'voice.m4a',
]);

export function meaningfulCaption(text: string | null = null, filename?: string | null): string {
  const value = (text ?? '').trim();
  if (!value || PLACEHOLDERS.has(value)) return '';
  if (filename && value === filename.trim() && /\.[A-Za-z0-9]{1,8}$/.test(value)) return '';
  return value;
}

// Tách chú thích thành đoạn thường và @mention (@ + chữ/số liền nhau, không có dấu câu cuối).
export function captionParts(text: string): { text: string; mention: boolean }[] {
  return text
    .split(/((?:^|(?<=\s))@[\p{L}\p{N}_.-]*[\p{L}\p{N}_])/u)
    .map((part, index) => ({ text: part, mention: index % 2 === 1 }))
    .filter((part) => part.text);
}

// Ảnh có bản xem trước kèm chú thích có nghĩa: hiển thị trong bong bóng thường thay vì ảnh trần.
export function isCaptionedImage(
  text: string | null = null,
  attachment?: { kind: string; preview?: string | null; filename?: string | null } | null,
): boolean {
  return attachment?.kind === 'image' && !!attachment.preview && !!meaningfulCaption(text, attachment.filename);
}
