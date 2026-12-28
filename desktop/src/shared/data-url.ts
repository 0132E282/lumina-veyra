// Ảnh dạng data URL (base64) nằm trong thuộc tính src làm DOM nặng và phải giải mã lại mỗi lần vẽ.
// Đổi một lần sang đường dẫn tạm (blob:) rồi dùng lại; tối đa MAX_ENTRIES ảnh, ảnh cũ nhất bị thu hồi sau một lúc.
const MAX_ENTRIES = 300;
const MIN_LENGTH = 4_000; // ảnh nhỏ (biểu tượng, nhãn) giữ nguyên vì đổi không có lợi
const urls = new Map<string, string>();

export function objectUrlFor(src: string): string {
  if (!src.startsWith('data:image/') || src.length < MIN_LENGTH) return src;
  const hit = urls.get(src);
  if (hit) {
    urls.delete(src);
    urls.set(src, hit);
    return hit;
  }
  const comma = src.indexOf(',');
  const head = src.slice(5, comma);
  if (comma < 0 || !head.endsWith(';base64')) return src;
  try {
    const binary = atob(src.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const url = URL.createObjectURL(new Blob([bytes], { type: head.slice(0, -7) }));
    urls.set(src, url);
    if (urls.size > MAX_ENTRIES) {
      const [oldest, oldUrl] = urls.entries().next().value as [string, string];
      urls.delete(oldest);
      window.setTimeout(() => URL.revokeObjectURL(oldUrl), 30_000);
    }
    return url;
  } catch {
    return src;
  }
}
