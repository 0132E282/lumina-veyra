// Ký tự biểu cảm văn bản → emoji. Hàm thuần, không phụ thuộc giao diện.
const TABLE: Record<string, string> = {
  ':)': '🙂',
  ':-)': '🙂',
  ':d': '😄',
  ':-d': '😄',
  ':(': '🙁',
  ':-(': '🙁',
  ':>': '😏',
  ':v': '✌️',
  ':3': '😺',
  '<3': '❤️',
  ':p': '😛',
  ':-p': '😛',
  ';)': '😉',
  ';-)': '😉',
  ':o': '😮',
  ':-o': '😮',
  ":'(": '😢',
  ':*': '😘',
  ':|': '😐',
  xd: '😆',
};

export const EMOTICONS: ReadonlyArray<readonly [string, string]> = Object.entries(TABLE);

export type EmoticonReplacement = { text: string; caret: number; original: string; emoji: string };

/**
 * `text`/`caret` là trạng thái SAU khi người dùng vừa gõ một ký tự kết thúc (khoảng trắng/xuống dòng)
 * ngay trước con trỏ. Token đứng trước ký tự đó nếu là ký tự biểu cảm đứng riêng thì được thay bằng emoji.
 */
export function replaceEmoticon(text: string, caret: number): EmoticonReplacement | null {
  if (caret < 2 || caret > text.length || !/\s/.test(text[caret - 1]!)) return null;
  const end = caret - 1;
  let start = end;
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--;
  const original = text.slice(start, end);
  const emoji = TABLE[original.toLowerCase()];
  if (!emoji) return null;
  const before = text.slice(0, start);
  // Lệnh /… (cả ô soạn) và khối mã.
  if (/^\s*\//.test(text)) return null;
  if ((before.match(/```/g)?.length ?? 0) % 2 === 1) return null;
  const line = before.slice(before.lastIndexOf('\n') + 1).replace(/```/g, '');
  if ((line.match(/`/g)?.length ?? 0) % 2 === 1) return null;
  const next = before + emoji + text.slice(end);
  return { text: next, caret: caret - original.length + emoji.length, original, emoji };
}
