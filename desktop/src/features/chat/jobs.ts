// Việc “AI đảm nhận”: đọc câu lệnh trong chat thành loại việc. Không gọi AI để hiểu lệnh.
import type { NewTarget } from '@/features/publishing/api';
import { parseSchedule, type When } from './schedule.ts';

/** `instruction` là prompt cho AI; `description` là mô tả ngắn cho người đọc. */
export type AiJob = { instruction: string; description?: string } & (
  /** `text`: câu người dùng ghi sẵn, gửi nguyên văn; không có thì mỗi lần chạy AI soạn. */
  | { kind: 'message'; when: When; to: string; toName: string; text?: string }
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
export function typedTarget<T extends { name: string; owner: string; threadKey?: string }>(text: string, rows: T[]) {
  return (
    matchMention(text, rows, (row) => `@${row.name} · ${row.owner}`) ??
    matchMention(text, rows, (row) => `@${row.name}`) ??
    matchMention(text, rows, (row) => (row.threadKey ? '@' + row.threadKey.replace(/^(user|group):/, '') : '\u0000'))
  );
}

function matchMention<T>(text: string, rows: T[], mentionFor: (row: T) => string) {
  const lower = text.toLowerCase();
  let length = 0;
  let best: { row: T; at: number } | null = null;
  for (const row of rows) {
    const mention = mentionFor(row);
    const at = lower.indexOf(mention.toLowerCase());
    if (at < 0 || mention.length < length) continue;
    best = mention.length === length ? null : { row, at };
    length = mention.length;
  }
  if (!best) return null;
  return { row: best.row, rest: (text.slice(0, best.at) + text.slice(best.at + length)).trim() };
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
export function followUp(said: string, turns: AskedTurn[]) {
  const value = fold(said.normalize('NFC'))
    .trim()
    .replace(/[.!?…]+$/, '');
  const confirm =
    /^(da |toi )?(da )?((bat|cap)( quyen)? )?(roi|xong|ok|oke|duoc|dong y)( roi)?( do| day| nhe| nha| ban)?$/.test(
      value,
    ) || /^(toi )?(da )?(bat|cap)( quyen)? roi( do| day| nhe| nha)?$/.test(value) ||
    /^(toi )?(da )?(set ?up|cai dat|cai)( xong| roi)?( roi)?( do| day| nhe| nha)?$/.test(value);
  const order =
    isRetry(said) ||
    /^(hay )?(tu )?(thu lai|(lam|tao|giao|len|dat|thiet lap)( lai)?)( luon)?( cong viec| viec| lich| nhiem vu)?( nay| do)?( cho (toi|minh))?( di| luon| nhe| nha)*$/.test(
      value,
    ) ||
    /^(cong viec|sao (toi )?khong thay( cong viec| viec| lich)?|(chu )?khong phai (la )?huong dan)$/.test(value);
  const detail = said.length <= 160 && /khong (bi )?(chung|trung)|moi ngay (1|mot) cau/.test(value);
  if (!confirm && !order && !detail) return null;
  const askedOf = (turn: AskedTurn) => turn.question.slice(turn.reference?.length ?? 0).trim();
  // Đoạn hướng dẫn của AI được dán lại (“nhắn "tạo công việc"…”) không phải yêu cầu của người dùng.
  const requests = turns.filter((turn) => !/["“]\s*tạo công việc/i.test(turn.question));
  const last = [...turns].reverse().find((turn) => turn.model === 'Công việc');
  const failed = !!last?.answer.startsWith('Chưa giao được việc');
  if (failed && requests.includes(last!))
    return { asked: detail ? `${askedOf(last!)}. ${said.trim()}` : askedOf(last!), reference: last!.reference };
  if (!order && !failed) return null;
  for (const turn of [...requests].reverse()) {
    if (readIntent(askedOf(turn), !!turn.reference, new Date()))
      return { asked: askedOf(turn), reference: turn.reference };
  }
  return null;
}

/** “gửi đi”, “làm luôn”, “thực thi”: bảo app thực hiện thứ vừa soạn. */
export const asksToRun = (text: string) =>
  /^(ok |oke |duoc |roi )?(hay )?(gui|lam|thuc thi|thuc hien|chay)( no| tin nay| cai nay)?( di| luon| ngay| nhe| nha| cho (toi|minh))*$/.test(
    fold(text.normalize('NFC'))
      .trim()
      .replace(/[.!…]+$/, ''),
  );

function amendedTime(value: string) {
  const time = /\b(doi|sua|chuyen)\b.*?\b(\d{1,2})\s*(?:h|gio|:)\s*(\d\d)?/.exec(value);
  if (!time) return null;
  const hour = Number(time[2]) + (/\b(chieu|toi)\b/.test(value) && Number(time[2]) < 12 ? 12 : 0);
  return hour < 24 ? `${String(hour).padStart(2, '0')}:${time[3] ?? '00'}` : null;
}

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
    return null;
  const change =
    /khong (bi |duoc )?(trung|chung|lap)|trung (lap|lap)|moi ngay|cau truc|xung ho|ngan hon|dai hon|\b(doi|sua|chinh|them|chuyen)\b.*\b(gio|loi|cau|noi dung|yeu cau|lich|sang|thanh|vao|icon|emoji|\d{1,2}\s*h)|\bdung (icon|emoji|goi|viet)/.test(
      value,
    );
  if (!change) return null;
  const last = [...turns].reverse().find((turn) => turn.model === 'Công việc');
  // Đoạn chat chưa giao việc nào: chỉ coi là sửa khi câu nhắc tới công việc hoặc lịch.
  if (last ? !/^Đã (giao|sửa)/.test(last.answer) : !/\b(cong viec|lich|viec|tin chuc)\b/.test(value)) return null;
  const time = amendedTime(value);
  return {
    taskId: last?.taskId,
    asked: last?.question.slice(last.reference?.length ?? 0).trim() ?? '',
    change: said.trim(),
    ...(time && { time }),
  };
}

export const WHICH_JOB = 'Bạn muốn sửa việc nào?';

/** Câu trả lời bằng số cho câu hỏi “việc nào”: trả về thứ tự (từ 0) và lời sửa đã nói trước đó. */
export function pickJob(said: string, turns: AskedTurn[]) {
  const last = turns.at(-1);
  const number = /^\s*(?:số |việc )?(\d{1,2})\s*[.!]?$/i.exec(said.normalize('NFC'))?.[1];
  if (!number || last?.model !== 'Công việc' || !last.answer.startsWith(WHICH_JOB)) return null;
  return { index: Number(number) - 1, change: last.question.slice(last.reference?.length ?? 0).trim() };
}

/** Yêu cầu gửi AI để viết công việc thành một “skill” ba phần. Giờ và người nhận đã lưu riêng. */
export const promptRequest = (text: string) =>
  [
    'Viết yêu cầu dưới đây thành một skill để AI làm theo mỗi lần chạy. Chỉ trả về JSON:',
    '{"title":"tên việc, tối đa 8 chữ","description":"một câu cho biết việc này làm gì","prompt":"chỉ dẫn cho AI: mục tiêu, cách làm, điều cần tránh; mỗi ý một dòng","text":""}',
    '“text”: chỉ khi người dùng đã ghi sẵn nguyên văn câu cần gửi và không cần viết lại thì chép đúng từng chữ câu đó; còn cần AI soạn thì để trống.',
    'Bỏ giờ, lịch lặp, người nhận, tài khoản và các chữ kiểu “lên lịch cho tôi”. Sửa lỗi chính tả. Không thêm việc người dùng không yêu cầu. Yêu cầu sau thay cho yêu cầu trước nếu trái nhau.',
    `Yêu cầu: ${text}`,
  ].join('\n');

export type Skill = { title: string; description: string; instruction: string; text?: string };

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
  // Chỉ nhận câu cứng có thật trong yêu cầu, để AI không tự bịa nội dung gửi.
  const text = read(value.text, 2000);
  return {
    ...(text && fallback.includes(text) && { text }),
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

/** Công việc sau khi sửa theo câu nói thêm; `write` viết lại skill, trả null nếu bị dừng. */
export async function editedJob(
  old: AiJob,
  title: string,
  change: string,
  write: (text: string) => Promise<Skill | null>,
  time?: string,
) {
  let next = { ai: old, title };
  if (!onlyTime(change)) {
    const fixed = old.kind === 'message' && old.text ? `Câu cần gửi: “${old.text}”. ` : '';
    const skill = await write(`${old.instruction}. ${fixed}${change}`.slice(0, 2000));
    if (!skill) return;
    const ai = { ...old, instruction: skill.instruction, description: skill.description };
    if (ai.kind === 'message') {
      delete ai.text;
      if (skill.text) ai.text = skill.text;
    }
    next = { ai, title: skill.title };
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
  const clean = (value = '') => value.trim().slice(0, 80);
  const keyword = clean(
    text.match(/["“']([^"”']+)["”']/)?.[1] ?? text.match(/(?:chứa|có chữ)\s+(.+?)(?=\s+thì|,|$)/i)?.[1],
  );
  const from = clean(text.match(/(?<!\p{L})từ\s+(?!@)(.+?)(?=\s+(?:thì|chứa|có chữ|hãy|báo|tóm)|,|$)/iu)?.[1]);
  return { ...(keyword && { keyword }), ...(from && { from }) };
}

/** Lệnh cần tìm ngoài app: Google, web, hoặc kèm đường link. */
export const wantsWeb = (text: string) => /\b(google|web|tren mang|internet|topcv)\b|https?:\/\//.test(fold(text));

/** “khi có mail/tin nhắn … thì báo/tóm tắt/trả lời”. */
function readRule(value: string, text: string): Intent | null {
  const rule = value.match(/\b(khi|moi khi|neu)\b.*?\b(mail|email|thu moi|tin nhan|nhan tin|tin moi)\b/);
  if (!rule) return null;
  const channel = /mail|thu moi/.test(rule[2]!) ? 'mail' : 'message';
  const reply = /\b(tra loi|rep)\b/.test(value);
  if (!reply && !/\b(bao|thong bao|nhac|tom tat)\b/.test(value)) return null;
  const { keyword, from } = conditions(text);
  if (reply)
    return channel === 'mail'
      ? { kind: 'error', error: 'Mail chưa tự trả lời được. Bạn có thể đặt “khi có mail … thì báo tôi”.' }
      : { kind: 'reply', ...(keyword && { keyword }) };
  return {
    kind: 'watch',
    channel,
    summarize: /\btom tat\b/.test(value),
    ...(from && { from }),
    ...(keyword && { keyword }),
  };
}

/** Câu thường, để AI trả lời. `hasTarget`: đã chọn người nhận bằng @. */
export function readIntent(text: string, hasTarget: boolean, now: Date): Intent | null {
  const value = fold(text);
  const rule = readRule(value, text);
  if (rule) return rule;
  if (/(?<!\p{L})(tự|tu)( động| dong)? (trả lời|tra loi|rep)(?!\p{L})/u.test(text.normalize('NFC').toLowerCase())) {
    // “tắt tự động trả lời” là yêu cầu ngược lại.
    if (/\b(tat|dung|ngung|huy|khong|bo|xoa)\b.*\btu( dong)? (tra loi|rep)/.test(value)) return null;
    return { kind: 'reply' };
  }
  const plan = parseSchedule(text, now);
  if (!plan) return null;
  return scheduledIntent(text, value, hasTarget, plan);
}

function scheduledIntent(
  text: string,
  value: string,
  hasTarget: boolean,
  plan: When | { error: string },
): Intent | null {
  const emails = text.match(EMAIL) ?? [];
  const post = /\bdang\b.*\b(page|fanpage|trang|facebook|fb|linkedin)\b|\bdang bai\b/.test(value);
  const mail = emails.length > 0 && /\b(mail|email|thu)\b/.test(value);
  const check = !hasTarget && /\b(check|kiem tra|tong hop|tom tat|doc)\b/.test(value);
  if (!post && !mail && !hasTarget && wantsWeb(text))
    return 'error' in plan ? { kind: 'error', error: plan.error } : { kind: 'check', when: plan, web: true };
  if (!post && !mail && !check && !hasTarget) {
    // Muốn gửi theo lịch mà chưa rõ người nhận: báo ngay, không để AI trả lời thay.
    const wantsSend = /\b(lich|hen|nua)\b/.test(value) && /\b(chuc|chut|gui|nhan)\b/.test(value);
    if (wantsSend) return { kind: 'error', error: 'Chưa thấy người nhận: chọn người bằng @.' };
    return null;
  }
  return buildScheduledIntent(plan, { post, mail, check, emails, value });
}

function buildScheduledIntent(
  plan: When | { error: string },
  options: { post: boolean; mail: boolean; check: boolean; emails: string[]; value: string },
): Intent {
  const { post, mail, check, emails, value } = options;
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
