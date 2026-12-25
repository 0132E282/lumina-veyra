/** Limits are applied before rendering untrusted text in a conversation. */
export const MAX_TEXT_PREVIEW_BYTES = 1_048_576;
const MAX_PREVIEW_CHARS = 16_384;
const MAX_PREVIEW_LINES = 200;

export function decodeTextPreview(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_TEXT_PREVIEW_BYTES) throw new Error('Tệp vượt giới hạn xem trước 1 MB.');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new Error('binary');
    return text;
  } catch {
    throw new Error('Tệp không phải văn bản UTF-8 hợp lệ.');
  }
}

export function previewTextLines(text: string): { lines: string[]; truncated: boolean } {
  if (new TextEncoder().encode(text).byteLength > MAX_TEXT_PREVIEW_BYTES)
    throw new Error('Tệp vượt giới hạn xem trước 1 MB.');
  const clipped = text.slice(0, MAX_PREVIEW_CHARS);
  const lines = clipped.split(/\r\n|\n|\r/);
  return {
    lines: lines.slice(0, MAX_PREVIEW_LINES),
    truncated: text.length > clipped.length || lines.length > MAX_PREVIEW_LINES,
  };
}

/** Preview kept in memory for a TXT file the user has just sent. */
export function textPreviewFromBytes(bytes: Uint8Array): { lines: string[]; truncated: boolean } {
  return previewTextLines(decodeTextPreview(bytes));
}
