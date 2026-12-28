// Việc “AI đảm nhận”: đọc câu lệnh trong chat thành loại việc. Không gọi AI để hiểu lệnh.
import type { NewTarget } from '@/features/publishing/api';
import { parseSchedule, type When } from './schedule.ts';

export type AiJob = { instruction: string } & (
  | { kind: 'message'; when: When; to: string; toName: string }
  | { kind: 'reply'; to: string; toName: string; keyword?: string }
  /** Có mail hoặc tin nhắn đến khớp điều kiện thì báo. `since`: chỉ tính tin từ lúc giao việc. */
  | {
      kind: 'watch';
      channel: 'mail' | 'message';
      since: number;
      summarize: boolean;
      to?: string;
      toName?: string;
      from?: string;
      keyword?: string;
    }
  | { kind: 'mail'; when: When; from: string; email: string; send: boolean }
  | { kind: 'post'; when: When; targets: NewTarget[] }
  | { kind: 'check'; when: When; web?: boolean }
);

/** Người nhận được gõ hoặc dán dạng chữ “@Tên · Kênh · Tài khoản” thay vì chọn từ danh sách @. */
export function typedTarget<T extends { name: string; owner: string }>(text: string, rows: T[]) {
  const lower = text.toLowerCase();
  const full = rows.map((row) => ({ row, mention: `@${row.name} · ${row.owner}` }));
  const short = rows.map((row) => ({ row, mention: `@${row.name}` }));
  for (const list of [full, short]) {
    const hits = list.filter((item) => lower.includes(item.mention.toLowerCase()));
    // Tên dài nhất thắng; hai người cùng tên thì không đoán.
    const longest = Math.max(0, ...hits.map((item) => item.mention.length));
    const best = hits.filter((item) => item.mention.length === longest);
    if (best.length === 1) {
      const at = lower.indexOf(best[0]!.mention.toLowerCase());
      const rest = (text.slice(0, at) + text.slice(at + longest)).trim();
      return { row: best[0]!.row, rest };
    }
  }
}

export type Intent =
  | { kind: 'reply'; keyword?: string }
  | { kind: 'watch'; channel: 'mail' | 'message'; summarize: boolean; from?: string; keyword?: string }
  | { kind: 'message' | 'post'; when: When }
  | { kind: 'check'; when: When; web?: boolean }
  | { kind: 'mail'; when: When; emails: string[]; send: boolean }
  | { kind: 'error'; error: string };

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** “lên lịch lại”: câu không có gì ngoài yêu cầu làm lại lịch. */
export const isRetry = (text: string) =>
  /^(len|dat|giao)( lai)? (lich|viec)( lai)?( di| nhe| giup toi| cho toi)?[.!]?$/.test(fold(text).trim());

/** Điều kiện “chứa …” và “từ …” trong câu quy tắc. */
function conditions(text: string) {
  const clean = (value?: string) => value?.trim().slice(0, 80) || undefined;
  const keyword = clean(
    text.match(/["“']([^"”']+)["”']/)?.[1] ?? text.match(/(?:chứa|có chữ)\s+(.+?)(?=\s+thì|,|$)/i)?.[1],
  );
  const from = clean(text.match(/(?<!\p{L})từ\s+(?!@)(.+?)(?=\s+(?:thì|chứa|có chữ|hãy|báo|tóm)|,|$)/iu)?.[1]);
  return { keyword, from };
}

/** Lệnh cần tìm ngoài app: Google, web, hoặc kèm đường link. */
export const wantsWeb = (text: string) => /\b(google|web|tren mang|internet|topcv)\b|https?:\/\//.test(fold(text));

/** “khi có mail/tin nhắn … thì báo/tóm tắt/trả lời”. */
function readRule(value: string, text: string): Intent | undefined {
  const rule = value.match(/\b(khi|moi khi|neu)\b.*?\b(mail|email|thu moi|tin nhan|nhan tin|tin moi)\b/);
  if (!rule) return;
  const channel = /mail|thu moi/.test(rule[2]!) ? 'mail' : 'message';
  const reply = /\b(tra loi|rep)\b/.test(value);
  if (!reply && !/\b(bao|thong bao|nhac|tom tat)\b/.test(value)) return;
  const { keyword, from } = conditions(text);
  if (reply)
    return channel === 'mail'
      ? { kind: 'error', error: 'Mail chưa tự trả lời được. Bạn có thể đặt “khi có mail … thì báo tôi”.' }
      : { kind: 'reply', keyword };
  return { kind: 'watch', channel, summarize: /\btom tat\b/.test(value), from, keyword };
}

/** undefined: câu thường, để AI trả lời. `hasTarget`: đã chọn người nhận bằng @. */
export function readIntent(text: string, hasTarget: boolean, now: Date): Intent | undefined {
  const value = fold(text);
  const rule = readRule(value, text);
  if (rule) return rule;
  if (/(?<!\p{L})(tự|tu)( động| dong)? (trả lời|tra loi|rep)(?!\p{L})/u.test(text.normalize('NFC').toLowerCase()))
    // “tắt tự động trả lời” là yêu cầu ngược lại.
    return /\b(tat|dung|ngung|huy|khong|bo|xoa)\b.*\btu( dong)? (tra loi|rep)/.test(value)
      ? undefined
      : { kind: 'reply' };
  const plan = parseSchedule(text, now);
  if (!plan) return;
  const emails = text.match(EMAIL) ?? [];
  const post = /\bdang\b.*\b(page|fanpage|trang|facebook|fb|linkedin)\b|\bdang bai\b/.test(value);
  const mail = emails.length > 0 && /\b(mail|email|thu)\b/.test(value);
  const check = !hasTarget && /\b(check|kiem tra|tong hop|tom tat|doc)\b/.test(value);
  if (!post && !mail && !hasTarget && wantsWeb(text))
    return 'error' in plan ? { kind: 'error', error: plan.error } : { kind: 'check', when: plan, web: true };
  if (!post && !mail && !check && !hasTarget) {
    // Muốn gửi theo lịch mà chưa rõ người nhận: báo ngay, không để AI trả lời thay.
    const wantsSend = /\b(lich|hen)\b/.test(value) && /\b(chuc|gui|nhan)\b/.test(value);
    return wantsSend ? { kind: 'error', error: 'Chưa thấy người nhận: chọn người bằng @.' } : undefined;
  }
  if ('error' in plan) return { kind: 'error', error: plan.error };
  if (post) return { kind: 'post', when: plan };
  if (mail)
    return {
      kind: 'mail',
      when: plan,
      emails,
      send: /\bgui\b/.test(value) && !/\bnhap\b|\b(dung|chua|khong) gui\b/.test(value),
    };
  return { kind: check ? 'check' : 'message', when: plan };
}
