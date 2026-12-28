import { TONE } from '../../prompts/tone.ts';

type ToneKey = keyof typeof TONE;

const normalizeLabel = (name: string) =>
  name.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replace(/\s+/g, ' ');
export const isCustomer = (names: string[]) =>
  names.some((name) => ['khach hang', 'khach hang vip', 'khach', 'customer'].includes(normalizeLabel(name)));

// Quy tắc theo thứ tự ưu tiên: khách hàng trước, rồi vai vế cụ thể, rồi nhãn chung (gia đình, công việc, bạn bè).
const RULES: [roles: string[], tone: ToneKey][] = [
  [['cha me', 'bo me', 'ba me'], 'parents'],
  [['ong ba'], 'grandparents'],
  [['anh chi'], 'elder'],
  [['em trai', 'em gai'], 'younger'],
  [
    ['gia dinh', 'cha', 'me', 'ba', 'bo', 'ma', 'anh trai', 'chi gai', 'anh chi em', 'ong', 'ba ngoai', 'ba noi'],
    'family',
  ],
  [['cong viec', 'dong nghiep', 'doi tac'], 'work'],
  [['ban be', 'ban than', 'friends'], 'friends'],
];

// Prefer a respectful register if a conversation has several relationship labels.
export function replyToneKey(names: string[]): ToneKey | '' {
  if (!names.length) return '';
  if (isCustomer(names)) return 'customer';
  const labels = new Set(names.map(normalizeLabel));
  return RULES.find(([roles]) => roles.some((role) => labels.has(role)))?.[1] ?? 'fallback';
}

export function replyTone(names: string[]): string {
  const key = replyToneKey(names);
  return key && TONE[key];
}

// Icons/emoji in AI replies: off by default. Only friend or family conversations (by label) may get them,
// or a conversation whose own instructions ask for them.
const ICON_ASK = /icon|emoji|biểu tượng|biểu cảm|bieu tuong|bieu cam/i;
const ICON_LABELS = new Set(RULES.filter(([, tone]) => tone !== 'work').flatMap(([roles]) => roles));
export function allowsIcons(names: string[], instructions: string[] = []): boolean {
  if (isCustomer(names)) return instructions.some((text) => ICON_ASK.test(text));
  return (
    names.some((name) => ICON_LABELS.has(normalizeLabel(name))) || instructions.some((text) => ICON_ASK.test(text))
  );
}

export function stripIcons(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\u20E3]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .trim();
}
