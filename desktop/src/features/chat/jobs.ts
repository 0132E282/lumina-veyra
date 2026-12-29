// Việc “AI đảm nhận”: đọc câu lệnh trong chat thành loại việc. Không gọi AI để hiểu lệnh.
import type { NewTarget } from '@/features/publishing/api';
import { parseSchedule, type When } from './schedule.ts';

/** `instruction` là prompt cho AI; `description` là mô tả ngắn cho người đọc. */
export type AiJob = { instruction: string; description?: string } & (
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

type AskedTurn = { question: string; reference?: string; answer: string; model?: string; taskId?: string };

/**
 * Câu nói tiếp một yêu cầu giao việc trong đoạn chat: xác nhận đã cấp quyền (“rồi”), bảo làm (“tạo công việc đi”)
 * hoặc thêm điều kiện (“mỗi ngày một câu không lặp”). Trả về yêu cầu gốc để app tự giao, không hỏi AI.
 */
export function followUp(said: string, turns: AskedTurn[]): { asked: string; reference?: string } | undefined {
  const value = fold(said.normalize('NFC'))
    .trim()
    .replace(/[.!?…]+$/, '');
  const confirm =
    /^(da |toi )?(da )?((bat|cap)( quyen)? )?(roi|xong|ok|oke|duoc|dong y)( roi)?( do| day| nhe| nha| ban)?$/.test(
      value,
    ) || /^(toi )?(da )?(bat|cap)( quyen)? roi( do| day| nhe| nha)?$/.test(value);
  const order =
    isRetry(said) ||
    /^(hay )?(tu )?(thu lai|lam|tao|giao|len|dat|thiet lap)( luon)?( cong viec| viec| lich| nhiem vu)?( nay| do)?( cho (toi|minh))?( di| luon| nhe| nha)*$/.test(
      value,
    ) ||
    /^(cong viec|sao (toi )?khong thay( cong viec| viec| lich)?|(chu )?khong phai (la )?huong dan)$/.test(value);
  const detail = said.length <= 160 && /khong (bi )?(chung|trung)|moi ngay (1|mot) cau/.test(value);
  if (!confirm && !order && !detail) return;
  const askedOf = (turn: AskedTurn) => turn.question.slice(turn.reference?.length ?? 0).trim();
  const last = [...turns].reverse().find((turn) => turn.model === 'Công việc');
  if (last?.answer.startsWith('Chưa giao được việc'))
    return { asked: detail ? `${askedOf(last)}. ${said.trim()}` : askedOf(last), reference: last.reference };
  if (!order) return;
  for (const turn of [...turns].reverse()) {
    if (readIntent(askedOf(turn), !!turn.reference, new Date()))
      return { asked: askedOf(turn), reference: turn.reference };
  }
}

/** “gửi đi”, “làm luôn”, “thực thi”: bảo app thực hiện thứ vừa soạn. */
export const asksToRun = (text: string) =>
  /^(ok |oke |duoc |roi )?(hay )?(gui|lam|thuc thi|thuc hien|chay)( no| tin nay| cai nay)?( di| luon| ngay| nhe| nha| cho (toi|minh))*$/.test(
    fold(text.normalize('NFC'))
      .trim()
      .replace(/[.!…]+$/, ''),
  );

/**
 * Câu chỉnh công việc vừa giao trong đoạn chat (“không trùng cấu trúc câu”, “đổi sang 7h”): app sửa luôn việc đó,
 * không bắt tạo mới. `time` có khi câu đổi giờ.
 */
export function amendment(said: string, turns: AskedTurn[]) {
  const value = fold(said.normalize('NFC'));
  // Câu có @người, hẹn giờ mới đầy đủ hoặc bảo “tạo” là một yêu cầu khác.
  if (
    said.length > 200 ||
    said.includes('@') ||
    /\b(tao|giao) (cong viec|viec|lich)\b|\bhang ngay\b.*\b(nhan|gui)\b/.test(value)
  )
    return;
  const change =
    /khong (bi |duoc )?(trung|chung|lap)|trung (lap|lap)|moi ngay|cau truc|xung ho|ngan hon|dai hon|\b(doi|sua|chinh|them|chuyen)\b.*\b(gio|loi|cau|noi dung|yeu cau|lich|sang|thanh|vao|icon|emoji|\d{1,2}\s*h)|\bdung (icon|emoji|goi|viet)/.test(
      value,
    );
  if (!change) return;
  const last = [...turns].reverse().find((turn) => turn.model === 'Công việc');
  // Đoạn chat chưa giao việc nào: chỉ coi là sửa khi câu nhắc tới công việc hoặc lịch.
  if (last ? !/^Đã (giao|sửa)/.test(last.answer) : !/\b(cong viec|lich|viec|tin chuc)\b/.test(value)) return;
  const time = /\b(doi|sua|chuyen)\b.*?\b(\d{1,2})\s*(?:h|gio|:)\s*(\d\d)?/.exec(value);
  const hour = time ? Number(time[2]) + (/\b(chieu|toi)\b/.test(value) && Number(time[2]) < 12 ? 12 : 0) : 0;
  return {
    taskId: last?.taskId,
    asked: last?.question.slice(last.reference?.length ?? 0).trim() ?? '',
    change: said.trim(),
    ...(time && hour < 24 && { time: `${String(hour).padStart(2, '0')}:${time[3] ?? '00'}` }),
  };
}

export const WHICH_JOB = 'Bạn muốn sửa việc nào?';

/** Câu trả lời bằng số cho câu hỏi “việc nào”: trả về thứ tự (từ 0) và lời sửa đã nói trước đó. */
export function pickJob(said: string, turns: AskedTurn[]) {
  const last = turns.at(-1);
  const number = /^\s*(?:số |việc )?(\d{1,2})\s*[.!]?$/i.exec(said.normalize('NFC'))?.[1];
  if (!number || last?.model !== 'Công việc' || !last.answer.startsWith(WHICH_JOB)) return;
  return { index: Number(number) - 1, change: last.question.slice(last.reference?.length ?? 0).trim() };
}

/** Yêu cầu gửi AI để viết công việc thành một “skill” ba phần. Giờ và người nhận đã lưu riêng. */
export const promptRequest = (text: string) =>
  [
    'Viết yêu cầu dưới đây thành một skill để AI làm theo mỗi lần chạy. Chỉ trả về JSON:',
    '{"title":"tên việc, tối đa 8 chữ","description":"một câu cho biết việc này làm gì","prompt":"chỉ dẫn cho AI: mục tiêu, cách làm, điều cần tránh; mỗi ý một dòng"}',
    'Bỏ giờ, lịch lặp, người nhận, tài khoản và các chữ kiểu “lên lịch cho tôi”. Sửa lỗi chính tả. Không thêm việc người dùng không yêu cầu. Yêu cầu sau thay cho yêu cầu trước nếu trái nhau.',
    `Yêu cầu: ${text}`,
  ].join('\n');

export type Skill = { title: string; description: string; instruction: string };

/** AI trả sai dạng thì giữ nguyên câu người dùng gõ. */
export function parseSkill(answer: string, fallback: string): Skill {
  let value: Record<string, unknown> = {};
  try {
    value = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) ?? {};
  } catch {
    /* Dùng câu gốc. */
  }
  const read = (field: unknown, limit: number) => (typeof field === 'string' ? field.trim().slice(0, limit) : '');
  const instruction = read(value.prompt, 2000) || fallback;
  return {
    title: read(value.title, 200) || instruction.split('\n')[0]!.slice(0, 200),
    description: read(value.description, 300),
    instruction,
  };
}

/** Câu chỉ đổi giờ thì giữ nguyên prompt. */
export const onlyTime = (text: string) =>
  /^(doi|sua|chuyen)( gio| lich)?( (sang|thanh|lai))? \d{1,2}\s*(h|gio|:)\s*(\d\d)?( (sang|trua|chieu|toi))?( nhe| nha| di)?$/.test(
    fold(text.normalize('NFC'))
      .trim()
      .replace(/[.!]+$/, ''),
  );

/** Công việc sau khi sửa theo câu nói thêm; `write` viết lại skill, trả undefined nếu bị dừng. */
export async function editedJob(
  old: AiJob,
  title: string,
  change: string,
  write: (text: string) => Promise<Skill | undefined>,
  time?: string,
) {
  let next = { ai: old, title };
  if (!onlyTime(change)) {
    const skill = await write(`${old.instruction}. ${change}`.slice(0, 2000));
    if (!skill) return;
    next = { ai: { ...old, instruction: skill.instruction, description: skill.description }, title: skill.title };
  }
  if (time && 'when' in next.ai) next.ai = { ...next.ai, when: { ...next.ai.when, time } };
  return next;
}

/** Câu hỏi “sửa việc nào” kèm danh sách đánh số. */
export const whichJob = (jobs: { label: string; trigger: string; title: string }[]) =>
  [
    `${WHICH_JOB} Trả lời bằng số.`,
    ...jobs.map((job, index) => `${index + 1}. ${job.label}: ${job.trigger} (${job.title.slice(0, 60)})`),
  ].join('\n');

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
