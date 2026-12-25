export type Gender = 'male' | 'female' | '';
export const titles = [
  'anh',
  'chị',
  'bạn',
  'mày',
  'em',
  'ba',
  'mẹ',
  'ông',
  'bà',
  'cô',
  'chú',
  'con',
  'cháu',
  'cậu',
] as const;
export const selves = ['em', 'mình', 'tao', 'tôi', 'tớ', 'anh', 'chị', 'con', 'cháu', 'ba', 'mẹ'] as const;
type Address = string;
export type Pronouns = { recipient?: string; selfName?: string };
export const pronounLimit = 40;

// Free-typed title: strip control characters, collapse spaces, cap length; empty means automatic.
export function cleanPronoun(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const text = value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, pronounLimit)
    .trim();
  return text || undefined;
}

export function requestedAddress(prompt: string): Address | undefined {
  const line = normalize(prompt)
    .split(/\r?\n/)
    .find((line) => !line.includes('=>') && /^(?:gọi|xưng hô)/.test(line));
  return line?.match(
    /^(?:gọi|xưng hô)(?: khách| người nhắn)?(?: bằng| là)?[ :]+(mày|bạn|anh|chị|em)(?=[ .,!?]|$)/u,
  )?.[1] as Address | undefined;
}

// Use explicit titles, never infer a person's gender from a bare name or a photo.
export function customerAddress(gender: Gender | undefined, name: string, nickname: string): Address | undefined {
  if (gender === 'male') return 'anh';
  if (gender === 'female') return 'chị';
  const titles = [name, nickname].map(
    (value) =>
      value
        .trim()
        .toLowerCase()
        .match(/^(anh|chị)\s+\p{L}/u)?.[1],
  );
  if (titles.includes('anh') && titles.includes('chị')) return;
  if (titles.includes('anh')) return 'anh';
  if (titles.includes('chị')) return 'chị';
}

function normalize(text: string) {
  return text
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[ \t]+/g, ' ');
}

// Customer replies are selected locally. Never treat free-form instructions or
// model output as evidence, even if they contain a plausible quote.
export function checkedCustomerReply(
  address: Address | undefined,
  message: string,
  sources: string[],
  prefs: Pronouns = {},
) {
  address = prefs.recipient ?? requestedAddress(sources[0] ?? '') ?? address;
  if (!address) return;
  const question = normalize(message);
  if (!question || /[\r\n]/u.test(question)) return;
  const formal = ['anh', 'chị', 'ba', 'mẹ', 'ông', 'bà', 'cô', 'chú'].includes(address);
  const self = prefs.selfName ?? (['anh', 'chị'].includes(address) ? 'em' : undefined);
  const verb = /^(?:xin chào|chào|alo|hello|hi)(?: em)?(?: ạ)?[!.]*$/u.test(question)
    ? 'chào'
    : /^(?:cảm ơn|cám ơn|thanks)(?: em)?(?: ạ)?[!.]*$/u.test(question)
      ? 'cảm ơn'
      : undefined;
  if (verb) {
    const body = (self ? self + ' ' : '') + verb + ' ' + address;
    return formal ? 'Dạ ' + body + ' ạ!' : body[0]!.toUpperCase() + body.slice(1) + '!';
  }

  let answer: string | undefined;
  for (const source of sources) {
    for (const line of source.split(/\r?\n/u)) {
      const [key, value, extra] = line.split('=>');
      if (value === undefined || normalize(key!) !== question) continue;
      const template = value.trim().normalize('NFC');
      const text = template.replaceAll('{khách}', address).replaceAll('{xưng}', self ?? '{xưng}');
      if (extra !== undefined || !text || /[{}]/u.test(text) || (answer && answer !== text)) return;
      const words: string[] = normalize(template).match(/\p{L}+/gu) ?? [];
      if (['anh', 'chị'].some((word) => word !== address && word !== self && words.includes(word))) return;
      if (/không (biết|rõ|chắc|đủ thông tin)|thiếu thông tin|chưa (biết|rõ|có thông tin)/iu.test(text)) return;
      answer = text;
    }
  }
  return answer;
}
