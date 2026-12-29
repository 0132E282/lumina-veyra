// Danh mục sự kiện và hành động của app cho AI chọn. AI chỉ chọn; app kiểm tra rồi mới tạo việc.
import { wantsWeb, type Intent } from './jobs.ts';
import type { When } from './schedule.ts';

/** Sự kiện kích hoạt. */
const EVENTS = {
  time: 'đến giờ: {"time":"HH:MM"} hằng ngày; thêm "days":[0-6] (0 = Chủ nhật) cho hằng tuần; hoặc "date":"YYYY-MM-DD" cho một lần',
  message: 'có tin nhắn đến',
  mail: 'có mail đến',
};

/** Hành động app chạy được, kèm sự kiện dùng được. */
const ACTIONS = {
  send_message: 'soạn và gửi tin cho người đã chọn (sự kiện: time)',
  reply_message: 'soạn và trả lời tin vừa đến của người đã chọn (sự kiện: message)',
  notify: 'báo cho chủ app (sự kiện: message, mail)',
  summarize: 'tóm tắt rồi báo cho chủ app (sự kiện: message, mail)',
  check: 'đọc dữ liệu trong app hoặc tìm trên web rồi báo lại (sự kiện: time)',
  draft_mail: 'soạn nháp mail (sự kiện: time)',
  send_mail: 'soạn và gửi mail (sự kiện: time)',
  publish_post: 'viết và đăng bài lên Page, LinkedIn hoặc Facebook cá nhân (sự kiện: time)',
};

/** Câu có vẻ là giao việc lặp lại hoặc theo sự kiện thì mới hỏi AI, để câu thường không tốn thêm lượt. */
export function looksLikeAutomation(text: string) {
  const value = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
  // Có giờ cụ thể kèm việc cần làm cũng là giao việc, dù gõ thiếu chữ “hằng ngày”.
  const timed =
    /\b\d{1,2}\s*(h|gio|gioi|:\d\d)\b/.test(value) && /\b(nhan|gui|chuc|bao|nhac|check|kiem tra|dang)\b/.test(value);
  return (
    timed ||
    /\b(khi|moi khi|hang (ngay|tuan|gio)|moi (ngay|sang|toi|tuan)|len lich|dat lich|hen gio|tu dong|dinh ky)\b/.test(
      value,
    )
  );
}

export function planJob(command: string, target: string | null = null, now: Date) {
  return [
    'Bạn chọn sự kiện và hành động cho lệnh dưới đây. Chỉ trả về một đối tượng JSON, không lời dẫn.',
    'Sự kiện:',
    ...Object.entries(EVENTS).map(([name, about]) => `- ${name}: ${about}`),
    'Hành động:',
    ...Object.entries(ACTIONS).map(([name, about]) => `- ${name}: ${about}`),
    'Dạng trả về: {"event":"time|message|mail","action":"...","time":"HH:MM","days":[],"date":"","from":"","keyword":""}. Chỉ điền trường lệnh có nói.',
    'Nếu đó là câu hỏi hay trò chuyện, hoặc thiếu giờ cho sự kiện time, hoặc không hành động nào làm được, trả về {"action":"none"}.',
    `Bây giờ: ${now.toLocaleString('vi-VN')}. Người đã chọn: ${target ?? 'chưa chọn'}.`,
    `Lệnh: ${command}`,
  ].join('\n');
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const word = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 80) : '');

function when(plan: Record<string, unknown>): When | null {
  const time = String(plan.time ?? '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const date = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(plan.date ?? ''));
  if (date) return { time, date: new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).toDateString() };
  const days = Array.isArray(plan.days)
    ? plan.days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6)
    : [];
  return days.length ? { time, days: [...new Set(days)] } : { time };
}

/** Bỏ qua khi không phải giao việc, hoặc AI trả về sai dạng. */
export function parseJob(answer: string, command: string): Intent | null {
  let plan: Record<string, unknown>;
  try {
    plan = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const { event } = plan;
  if (event === 'message' || event === 'mail') return eventIntent(event, plan);
  const at = event === 'time' ? when(plan) : null;
  return at ? timedIntent(plan.action, at, command) : null;
}

function eventIntent(event: 'mail' | 'message', plan: Record<string, unknown>): Intent | null {
  const { action } = plan;
  const keyword = word(plan.keyword);
  const from = word(plan.from);
  if (action === 'reply_message' && event === 'message') return { kind: 'reply', ...(keyword && { keyword }) };
  if (action !== 'notify' && action !== 'summarize') return null;
  return {
    kind: 'watch',
    channel: event,
    summarize: action === 'summarize',
    ...(from && { from }),
    ...(keyword && { keyword }),
  };
}

function timedIntent(action: unknown, at: When, command: string): Intent | null {
  if (action === 'send_message') return { kind: 'message', when: at };
  if (action === 'check') return { kind: 'check', when: at, ...(wantsWeb(command) && { web: true }) };
  if (action === 'publish_post') return { kind: 'post', when: at };
  if (action === 'draft_mail' || action === 'send_mail') {
    // Người nhận chỉ lấy từ chính câu lệnh, không nhận địa chỉ AI tự nghĩ ra.
    const emails = command.match(EMAIL) ?? [];
    if (emails.length) return { kind: 'mail', when: at, emails, send: action === 'send_mail' };
  }
  return null;
}
