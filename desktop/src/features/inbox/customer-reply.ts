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
export type Pronouns = { recipient?: string | null; selfName?: string | null };
export const pronounLimit = 40;

// Free-typed title: strip control characters, collapse spaces, cap length; empty means automatic.
export function cleanPronoun(value: unknown) {
  if (typeof value !== 'string') return null;
  const text = value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, pronounLimit)
    .trim();
  return text || null;
}

export function requestedAddress(prompt: string) {
  const line = normalize(prompt)
    .split(/\r?\n/)
    .find((line) => !line.includes('=>') && /^(?:gọi|xưng hô)/.test(line));
  return (
    line?.match(/^(?:gọi|xưng hô)(?: khách| người nhắn)?(?: bằng| là)?[ :]+(mày|bạn|anh|chị|em)(?=[ .,!?]|$)/u)?.[1] ??
    null
  );
}

// Use explicit titles, never infer a person's gender from a bare name or a photo.
export function customerAddress(gender: Gender | null = null, name: string, nickname: string) {
  if (gender === 'male') return 'anh';
  if (gender === 'female') return 'chị';
  const title = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .match(/^(anh|chị)\s+\p{L}/u)?.[1];
  const primary = title(name);
  const alias = title(nickname);
  if (primary && alias && primary !== alias) return null;
  return primary ?? alias ?? null;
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
  address: Address | null = null,
  message: string,
  sources: string[],
  prefs: Pronouns = {},
) {
  address = prefs.recipient ?? requestedAddress(sources[0] ?? '') ?? address;
  if (!address) return null;
  const question = normalize(message);
  if (!question || /[\r\n]/u.test(question)) return null;
  const self = prefs.selfName ?? (['anh', 'chị'].includes(address) ? 'em' : null);
  return greeting(question, address, self) ?? templateAnswer(question, sources, address, self);
}

function greeting(question: string, address: string, self: string | null) {
  const formal = ['anh', 'chị', 'ba', 'mẹ', 'ông', 'bà', 'cô', 'chú'].includes(address);
  const verb = /^(?:xin chào|chào|alo|hello|hi)(?: em)?(?: ạ)?[!.]*$/u.test(question)
    ? 'chào'
    : /^(?:cảm ơn|cám ơn|thanks)(?: em)?(?: ạ)?[!.]*$/u.test(question)
      ? 'cảm ơn'
      : null;
  if (verb) {
    const body = (self ? self + ' ' : '') + verb + ' ' + address;
    return formal ? 'Dạ ' + body + ' ạ!' : body[0]!.toUpperCase() + body.slice(1) + '!';
  }

  return null;
}

function templateAnswer(question: string, sources: string[], address: string, self: string | null) {
  let answer: string | null = null;
  for (const source of sources) {
    for (const line of source.split(/\r?\n/u)) {
      const [key, value, extra] = line.split('=>');
      if (value == null || normalize(key!) !== question) continue;
      const template = value.trim().normalize('NFC');
      const text = template.replaceAll('{khách}', address).replaceAll('{xưng}', self ?? '{xưng}');
      if (extra != null || !text || /[{}]/u.test(text) || (answer && answer !== text)) return null;
      if (!matchesCustomerTone(template, text, address, self)) return null;
      answer = text;
    }
  }
  return answer;
}

function matchesCustomerTone(template: string, text: string, address: string, self: string | null) {
  const words: string[] = normalize(template).match(/\p{L}+/gu) ?? [];
  if (['anh', 'chị'].some((word) => word !== address && word !== self && words.includes(word))) return false;
  if (/không (biết|rõ|chắc|đủ thông tin)|thiếu thông tin|chưa (biết|rõ|có thông tin)/iu.test(text)) return false;
  return true;
}
