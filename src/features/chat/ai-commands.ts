import { COMMAND_INSTRUCTIONS } from '../../prompts/commands.ts';

export const commands = [
  ['/read', 'Đọc tin gần đây trên máy'],
  ['/profile', 'Xem hồ sơ liên hệ'],
  ['/group', 'Xem thông tin nhóm'],
  ['/message', 'Nhắn tin · chọn nền tảng và người nhận'],
  ['/write', 'Soạn văn bản hoặc tin trả lời'],
  ['/summary', 'Tóm tắt nội dung'],
] as const;

export function parseCommand(input: string) {
  const match = /^\/(\w+)\b\s*/.exec(input.trimStart());
  const raw = match?.[1]?.toLowerCase();
  const name = raw === 'writing' || raw === 'wrating' || raw === 'reating' ? 'write' : raw === 'reading' ? 'read' : raw;
  const task = match ? input.trimStart().slice(match[0].length).trim() : input.trim();
  const local = name === 'read' || name === 'profile' || name === 'group';
  const instruction =
    name === 'write' || name === 'message'
      ? COMMAND_INSTRUCTIONS.write
      : name === 'summary'
        ? COMMAND_INSTRUCTIONS.summary
        : '';
  return { name, task, local, instruction };
}

export const foldName = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');

// Only a standalone @ starts a lookup. An @ inside an email belongs to the query.
export function parseMention(prefix: string) {
  const match = /(?:^|\s)@((?:(?:email|mail|message|messenger|zalo|linkedin|discord)\s+@)?(?:(?!\s@)[^\n])*)$/i.exec(
    prefix,
  );
  if (!match) return;
  const raw = match[1]!;
  const tag = /^(email|mail|message|messenger|zalo|linkedin|discord)(?:\s+|$)/i.exec(raw);
  const name = tag?.[1]?.toLowerCase();
  const channel =
    name === 'email' || name === 'mail'
      ? 'mail'
      : name === 'zalo' || name === 'linkedin' || name === 'discord'
        ? name
        : name
          ? 'messenger'
          : undefined;
  return {
    start: prefix.length - raw.length - 1,
    channel,
    query: foldName(
      raw
        .slice(tag?.[0].length ?? 0)
        .replace(/^@/, '')
        .trim(),
    ),
  };
}

export function matchesWords(words: string, text: string, search = false) {
  const normalize = (text: string) =>
    foldName(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const query = normalize(text);
  return (
    !!query &&
    words.split(/[,;\n]/).some((window) => {
      const word = normalize(window);
      return word && (search ? word.includes(query) : (' ' + query + ' ').includes(' ' + word + ' '));
    })
  );
}
