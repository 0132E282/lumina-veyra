// Provider timestamps are either seconds or milliseconds since the epoch.
const MAX_DATE_MS = 8_640_000_000_000_000;
export function toMs(value: string) {
  const count = Number(value);
  if (!(count > 0 && count <= MAX_DATE_MS)) return 0;
  return count < 1e12 ? count * 1000 : count;
}

const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });

export function timeLabel(value: string) {
  const count = Number(value);
  const date = new Date(Number.isFinite(count) && count > 0 ? (count < 1e12 ? count * 1000 : count) : value);
  return Number.isNaN(date.getTime()) ? '' : clock.format(date);
}

export function dayLabel(ms: number) {
  const date = new Date(ms);
  if (!ms || Number.isNaN(date.getTime())) return '';
  const time = clock.format(date);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
  return `${time} ${days === 0 ? 'Hôm nay' : days === 1 ? 'Hôm qua' : new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)}`;
}

/** Thread-list stamp: clock time for today, day/month for anything older. */
export function listTimeLabel(value: string, now = Date.now()) {
  const count = Number(value);
  const date = new Date(Number.isFinite(count) && count > 0 ? (count < 1e12 ? count * 1000 : count) : value);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === new Date(now).toDateString()) return timeLabel(value);
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' }).format(date);
}
