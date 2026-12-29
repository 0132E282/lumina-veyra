/** Lệnh hiện trong menu “/”. Việc khác chỉ cần gõ bằng lời. */
export const commands = [['/clear', 'Mở đoạn chat mới, bỏ ngữ cảnh cũ']] as const;

export function parseCommand(input: string) {
  const match = /^\/(\w+)\b\s*/.exec(input.trimStart());
  const raw = match?.[1]?.toLowerCase();
  const name = raw === 'writing' || raw === 'wrating' || raw === 'reating' ? 'write' : raw === 'reading' ? 'read' : raw;
  const task = match ? input.trimStart().slice(match[0].length).trim() : input.trim();
  const local = name === 'read' || name === 'profile' || name === 'group';
  // Loại hướng dẫn kèm theo lệnh; câu chữ do bộ dựng prompt thêm vào.
  const instruction: 'write' | 'summary' | null =
    name === 'write' || name === 'message' ? 'write' : name === 'summary' ? 'summary' : null;
  return { ...(name && { name }), task, local, instruction };
}

/** Gõ bằng lời “nhắn…”, “soạn…” cho người đã @: tạo bản nháp có nút gửi. */
export const asksToCompose = (text: string) =>
  /^\s*(hãy |giúp tôi |giúp mình )?(nhắn|gửi|soạn|viết|trả lời|rep)(?!\p{L})/iu.test(text.normalize('NFC'));

/** Ra lệnh gửi (“nhắn…”, “gửi…”, “trả lời…”) thì soạn xong hỏi gửi ngay; “soạn”, “viết” chỉ để bản nháp. */
export const asksToSendNow = (text: string) =>
  /^\s*(hãy |giúp tôi |giúp mình )?(nhắn|gửi|trả lời|rep)(?!\p{L})/iu.test(text.normalize('NFC'));

export const foldName = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');

// Only a standalone @ starts a lookup. An @ inside an email belongs to the query.
export function parseMention(prefix: string) {
  const match = /(?:^|\s)@((?:(?:email|mail|message|messenger|zalo|linkedin|discord)\s+@)?(?:(?!\s@)[^\n])*)$/i.exec(
    prefix,
  );
  if (!match) return null;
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
          : null;
  return {
    start: prefix.length - raw.length - 1,
    ...(channel && { channel }),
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
