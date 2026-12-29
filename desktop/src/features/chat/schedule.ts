// Đọc câu “lên lịch …” và tính giờ đến hạn. Không gọi AI để hiểu lịch.

/** Muộn hơn giờ hẹn quá mức này (vd mở app lúc trưa) thì bỏ qua lần đó. */
export const LATE_LIMIT_MINUTES = 180;

/** Không có `days` và `date` là hằng ngày; `days` là thứ trong tuần (0 = Chủ nhật); `date` là một lần (toDateString). */
export type When = { time: string; days?: number[]; date?: string };
export type Plan = When | { error: string };

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

const DAY_NAMES = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const DAY_WORDS: Record<string, number> = {
  2: 1,
  hai: 1,
  3: 2,
  ba: 2,
  4: 3,
  tu: 3,
  bon: 3,
  5: 4,
  nam: 4,
  6: 5,
  sau: 5,
  7: 6,
  bay: 6,
};

function readTime(text: string, value: string): string | null {
  const match = value.match(/\b(\d{1,2})\s*(?:h(?![a-z])|gio|:)\s*(\d{2})?(?!\d)/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  // Chỉ xét buổi đứng ngay cạnh giờ, chữ có dấu: “tôi” khác “tối”.
  const spoken = text.match(
    /(?:(sáng|trưa|chiều|tối|đêm)\s+(?:lúc\s+)?)?(?<!\d)\d{1,2}\s*(?:h(?!\p{L})|giờ|gio|:)\s*(?:\d{2})?\s*(sáng|trưa|chiều|tối|đêm)?(?!\p{L})/u,
  );
  const period = spoken?.[2] ?? spoken?.[1];
  if (period === 'đêm' && hour === 12) hour = 0;
  else if ((period === 'chiều' || period === 'tối' || (period === 'đêm' && hour >= 6)) && hour < 12) hour += 12;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function readDays(value: string): number[] {
  const days = [...value.matchAll(/\bthu\s*([2-7]|hai|ba|tu|bon|nam|sau|bay)\b/g)].map(
    (match) => DAY_WORDS[match[1]!]!,
  );
  if (/\bchu nhat\b/.test(value)) days.push(0);
  return [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

const addDays = (now: Date, days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);

function exactDate(exact: RegExpMatchArray, now: Date): Date | null {
  const [day, month] = [Number(exact[1]), Number(exact[2])];
  let date = new Date(Number(exact[3] ?? now.getFullYear()), month - 1, day);
  if (!exact[3] && date < addDays(now, 0)) date = new Date(now.getFullYear() + 1, month - 1, day);
  if (date.getDate() === day && date.getMonth() === month - 1) return date;
  return null;
}

function readDate(text: string, value: string, now: Date): Date | null {
  const exact = value.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/);
  if (exact) return exactDate(exact, now);
  if (/(?<!\p{L})(ngày|sáng|trưa|chiều|tối) mai(?!\p{L})/u.test(text)) return addDays(now, 1);
  if (/(?<!\p{L})(hôm|sáng|trưa|chiều|tối) nay(?!\p{L})/u.test(text)) return addDays(now, 0);
  const [weekday] = readDays(value);
  if (weekday == null) return null;
  return addDays(now, (weekday - now.getDay() + 7) % 7);
}

const SOON =
  // “chut” là gõ nhầm của “chúc”; chỗ chọn @người để lại hai khoảng trắng.
  /\b(?:(\d{1,3})\s*(phut|gio|tieng)\s+nua(?:\s+thi|\s+hay)?|sau\s+(\d{1,3})\s*(phut|gio|tieng)(?:\s+nua)?)\s+(?:nhan|gui|chuc|chut|bao|nhac|hoi|noi|check|kiem tra|dang)\b/;

/** “5 phút nữa gửi…”: một lần, tính từ bây giờ. */
function soon(value: string, now: Date): When | null {
  const match = SOON.exec(value);
  if (!match) return null;
  const unit = (match[2] ?? match[4]) === 'phut' ? 60_000 : 3_600_000;
  const at = new Date(Math.ceil((now.getTime() + Number(match[1] ?? match[3]) * unit) / 60_000) * 60_000);
  const time = [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':');
  return { time, date: at.toDateString() };
}

/** Câu thường, để AI trả lời. `error`: muốn lên lịch nhưng chưa làm được. */
export function parseSchedule(input: string, now: Date): Plan | null {
  // Gõ nhanh hay ra “6 giời”, và “sáng hàng nhắn…” (thiếu chữ “ngày”).
  const text = input
    .normalize('NFC')
    .toLowerCase()
    .replace(/(\d\s*)giời(?!\p{L})/gu, '$1giờ')
    .replace(
      /(?<!\p{L})(sáng|trưa|chiều|tối|đêm) (hàng|hằng)(?= (nhắn|gửi|chúc|báo|nhắc|check|đăng|kiểm)(?!\p{L}))/gu,
      '$1 hằng ngày',
    );
  const value = fold(text);
  const relative = soon(value, now);
  if (relative) return relative;
  const asked = /\b(len lich|dat lich|hen gio|hen lich)\b/.test(value);
  // Có dấu thì phải đúng chữ: “mới sáng” không phải “mỗi sáng”.
  const daily =
    /(?<!\p{L})(hàng|hằng|mỗi|hang|moi) (ngày|sáng|trưa|chiều|tối|đêm|ngay|sang|trua|chieu|toi)(?!\p{L})/u.test(text);
  const weekly = /\b(hang|moi) tuan\b|\bmoi (thu|chu nhat)\b|\b(thu \w+|chu nhat) hang\b/.test(value);
  const monthly = /\b(hang|moi) (thang|nam)\b/.test(value);
  if (!asked && !daily && !weekly) return null;
  if (monthly) return { error: 'Chưa hỗ trợ lịch hằng tháng hoặc hằng năm.' };
  const time = readTime(text, value);
  if (!time) {
    if (asked) return { error: 'Hãy ghi giờ cụ thể, ví dụ “6h sáng”.' };
    return null;
  }
  return scheduledDate(time, text, value, now, daily, weekly);
}

function scheduledDate(time: string, text: string, value: string, now: Date, daily: boolean, weekly: boolean): Plan {
  if (daily) return { time };
  if (weekly) {
    const days = readDays(value);
    return days.length ? { time, days } : { error: 'Hãy ghi thứ mấy trong tuần.' };
  }
  const date = readDate(text, value, now);
  if (!date) return { error: 'Hãy ghi ngày gửi (hôm nay, ngày mai, 5/1, thứ 6) hoặc “hàng ngày”, “hàng tuần”.' };
  if (date.toDateString() === now.toDateString() && passedToday(time, now))
    return { error: `${time} hôm nay đã qua. Hãy chọn giờ hoặc ngày khác.` };
  return { time, date: date.toDateString() };
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const late = (time: string, now: Date) => now.getHours() * 60 + now.getMinutes() - minutes(time);

export const passedToday = (time: string, now: Date) => late(time, now) >= 0;

const onDay = (when: When, day: Date) =>
  when.date ? when.date === day.toDateString() : (when.days?.includes(day.getDay()) ?? true);

export const isDue = (when: When, now: Date) =>
  onDay(when, now) && passedToday(when.time, now) && late(when.time, now) <= LATE_LIMIT_MINUTES;

/** Lịch một lần đã qua cả hạn gửi bù. */
export const missed = (when: When, now: Date) =>
  !!when.date &&
  now.getTime() - new Date(when.date).getTime() - minutes(when.time) * 60_000 > LATE_LIMIT_MINUTES * 60_000;

const dayMonth = (date: Date) => `${date.getDate()}/${date.getMonth() + 1}`;

export function describe(when: When): string {
  if (when.date) return `Một lần ${when.time} ngày ${dayMonth(new Date(when.date))}`;
  if (when.days) return `${when.days.map((day) => DAY_NAMES[day]).join(', ')} hằng tuần ${when.time}`;
  return `Hằng ngày ${when.time}`;
}

/** Ngày của lần gửi kế tiếp, dạng “29/12”. */
export function firstRun(when: When, now: Date): string {
  if (when.date) return dayMonth(new Date(when.date));
  for (let offset = passedToday(when.time, now) ? 1 : 0; ; offset++) {
    const day = addDays(now, offset);
    if (onDay(when, day)) return dayMonth(day);
  }
}
