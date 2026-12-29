import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { GOOGLE_SCOPE, MeetLink, useGoogleEvents } from '@/features/calendar/googleEvents';
import { PostDetail, PostTargets, useScheduledPosts } from '@/features/calendar/scheduledPosts';
import { openCalendar, ReminderForm } from '@/features/inbox/Reminders';
import { byTime, getReminders, saveReminders, useAllReminders, type Reminder } from '@/features/inbox/reminderStore';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

/**
 * Nguồn dữ liệu: nhắc hẹn Lumina lưu cục bộ (localStorage `veyra.reminders.v1`, xem reminderStore).
 * Bài đăng hẹn giờ: lịch sử đăng trong Lumina CLI (xem scheduledPosts); không gắn tài khoản chat nên ẩn khi lọc tài khoản.
 * Google Calendar: đọc lịch của tài khoản trợ lý AI (xem googleEvents); nhắc hẹn Lumina chỉ thêm sang bằng link template.
 */
type View = 'month' | 'week' | 'day';
type Occurrence = { key: string; at: number; reminder: Reminder };
type Kind = 'reminder' | 'post' | 'google';

// Lớp Tailwind. "!" ở màu/cỡ chữ/viền của <button> vì `button { color: inherit; font-size }` và `font: inherit` toàn cục không nằm trong layer.
const OUTLINE = 'focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!';
const PAGE_VARS =
  '[--cal-sub:#5a6270] [--cal-hour:#c3cad6] [--cal-half:#e4e8ef] [--cal-off:rgba(100,116,139,.07)] [--cal-today:rgba(32,97,222,.06)] [--cal-now:#c92a2a] dark:[--cal-sub:#c9c9c9] dark:[--cal-hour:#4d4d4d] dark:[--cal-half:#2a2a2a] dark:[--cal-off:rgba(255,255,255,.045)] dark:[--cal-today:rgba(130,180,255,.09)] dark:[--cal-now:#ff8a8a]';
const GRID_BOX =
  'min-h-0 min-w-0 rounded-[14px] border border-(--line) bg-(--surface) shadow-[0_1px_2px_rgba(16,24,40,.05)] max-[900px]:h-[70vh] max-[900px]:min-h-[420px]';
const RAISED = 'bg-[var(--raised,#f2f4f7)]';
const NAV_BTN =
  'grid size-[34px] cursor-pointer place-items-center rounded-lg border border-(--line) bg-transparent hover:border-(--blue-line) hover:bg-(--blue-soft) hover:text-(--blue)! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!';
const VIEW_BTN =
  'h-8 min-w-16 cursor-pointer rounded-[7px] border border-transparent bg-transparent px-3.5 text-[14px]! leading-none! font-medium! whitespace-nowrap text-(--ink)! opacity-[.78] hover:bg-(--blue-soft) hover:opacity-100 aria-pressed:border-(--blue-line) aria-pressed:bg-(--blue-soft) aria-pressed:font-bold! aria-pressed:text-(--blue)! aria-pressed:opacity-100 aria-pressed:shadow-[0_1px_3px_rgba(16,24,40,.18)] max-[640px]:min-w-0 max-[640px]:flex-[1_1_0] ' +
  OUTLINE;
const KIND_BTN =
  'group inline-flex h-8 cursor-pointer items-center gap-[7px] rounded-full border border-(--line) bg-transparent pr-3.5 pl-[11px] text-[13px]! font-medium! text-(--muted)! transition-[background-color,border-color,color] duration-[120ms] hover:border-(--blue-line) motion-reduce:transition-none aria-pressed:border-(--blue-line) aria-pressed:bg-(--blue-soft) aria-pressed:font-semibold! aria-pressed:text-(--blue)! ' +
  OUTLINE;
const KIND_DOT: Record<Kind, string> = {
  reminder: '[--dot:#2061de]',
  post: '[--dot:#d9822b]',
  google: '[--dot:#1a9d5c]',
};
const WEEKDAY =
  'border-b border-(--line) px-2 py-2.5 text-center text-[12px] font-semibold tracking-[.06em] text-(--cal-sub) uppercase max-[900px]:px-0.5 max-[900px]:py-2 max-[900px]:tracking-[.02em]';
const CHIP =
  'cursor-pointer overflow-hidden rounded-md text-left whitespace-nowrap text-ellipsis hover:brightness-[.96] focus-visible:outline-3! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!';
const CHIP_ON = ' border-0 border-l-[3px] border-l-(--blue) bg-(--blue-soft) font-medium! text-(--blue)!';
const CHIP_DONE =
  ' border border-(--line) border-l-transparent bg-[rgba(100,116,139,.12)] font-normal! text-(--cal-sub)!';
const GROUP_TITLE =
  'm-0 flex items-center gap-2 text-[14px] font-bold tracking-[.01em] text-[var(--ink,#101828)] [&_svg]:box-content [&_svg]:size-4 [&_svg]:flex-none [&_svg]:rounded-lg [&_svg]:bg-[color-mix(in_srgb,var(--dot,var(--blue))_16%,transparent)] [&_svg]:p-[5px] [&_svg]:text-(--dot,var(--blue))';
const NOTE = 'flex flex-col items-start gap-2 rounded-[10px] border border-(--line) bg-[var(--raised,#f8fafc)] p-3 ';
const NOTE_P = 'm-0 text-[13px] leading-normal text-(--cal-sub)';
const DETAIL_BTN =
  'box-border inline-flex min-h-[38px]! items-center justify-center gap-1.5! px-3.5! text-[14px]! leading-[1.2]! font-semibold! whitespace-nowrap no-underline focus:outline-none! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!';

const CALENDAR_SCOPE = 'lumina:calendar';
const NO_ACCOUNT = '__none';
const SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const FULL = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
const DAY = 86400000;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
const dayKey = (date: Date) => date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate();
const mondayOf = (date: Date) => addDays(startOfDay(date), -((date.getDay() + 6) % 7));
const time = (ms: number) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const longDate = (date: Date) =>
  date.toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
const accountOf = (reminder: Reminder) => reminder.account || NO_ACCOUNT;
const accountLabel = (id: string) =>
  id === NO_ACCOUNT ? 'Tạo từ Lịch (không gắn tài khoản)' : id.replace(/-/g, ' · ');
const repeatLabel = (row?: string) => (row === 'DAILY' ? 'Hằng ngày' : row === 'WEEKLY' ? 'Hằng tuần' : '');
/** Mốc tương đối so với giờ hiện tại, tính từ `at`; không lưu vào dữ liệu. */
function relativeLabel(at: number, now: number) {
  const diff = at - now,
    mins = Math.floor(Math.abs(diff) / 60000);
  if (mins < 1) return 'ngay bây giờ';
  const span =
    mins < 60 ? mins + ' phút' : mins < 1440 ? Math.floor(mins / 60) + ' giờ' : Math.floor(mins / 1440) + ' ngày';
  return diff > 0 ? 'sau ' + span : span + ' trước';
}

/** Nhắc hẹn lặp chỉ lưu lần tới, các lần sau được suy ra từ đó. */
function expand(rows: readonly Reminder[], from: Date, to: Date): Map<string, Occurrence[]> {
  const out = new Map<string, Occurrence[]>();
  const push = (reminder: Reminder, at: number, count: number) => {
    const key = dayKey(new Date(at));
    const list = out.get(key) ?? [];
    list.push({ key: reminder.id + ':' + count, at, reminder: reminder });
    out.set(key, list);
  };
  const end = to.getTime();
  function appendRecurring(reminder: Reminder) {
    const step = reminder.repeat === 'WEEKLY' ? 7 : 1;
    const date = new Date(reminder.at);
    for (let count = 0; date.getTime() < end && count < 400; count++, date.setDate(date.getDate() + step)) {
      if (date.getTime() >= from.getTime()) push(reminder, date.getTime(), count);
    }
  }
  for (const reminder of rows) {
    if (!reminder.repeat || reminder.done) {
      if (reminder.at >= from.getTime() && reminder.at < end) push(reminder, reminder.at, 0);
      continue;
    }
    appendRecurring(reminder);
  }
  for (const list of out.values()) list.sort((left, right) => left.at - right.at);
  return out;
}

function dayCellLabel(date: Date, isToday: boolean, count: number, isSel: boolean) {
  return (
    longDate(date) +
    (isToday ? ', hôm nay' : '') +
    ', ' +
    (count ? count + ' sự kiện' : 'không có sự kiện') +
    (isSel ? '. Nhấn Enter để tạo nhắc hẹn' : '')
  );
}

function dayCellClass(di: number, wi: number, weeks: number, isSel: boolean) {
  return (
    'flex min-h-0 min-w-0 cursor-pointer flex-col gap-[3px] overflow-hidden border-(--line) px-1.5 pt-1.5 pb-1 transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-(--blue) motion-reduce:transition-none' +
    (di < 6 ? ' border-r' : '') +
    (wi < weeks - 1 ? ' border-b' : '') +
    (isSel
      ? ' bg-(--blue-soft) shadow-[inset_0_0_0_1px_var(--blue-line,var(--blue))] outline-2 -outline-offset-2 outline-(--blue)'
      : (di >= 5 ? ' bg-[rgba(100,116,139,.04)]' : '') + ' hover:bg-[rgba(32,97,222,.05)]')
  );
}

function reminderAccountChips(acc: string, name?: string) {
  const [channel, ...rest] = acc === NO_ACCOUNT ? [] : acc.split('-');
  return [
    name,
    channel && channel.charAt(0).toUpperCase() + channel.slice(1),
    rest.length ? rest.join(' · ') : acc === NO_ACCOUNT ? 'Từ Lịch' : '',
  ].filter(Boolean);
}

const toLocalInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
/** Ngày hôm nay: sau 30 phút; ngày khác: 9:00 (ngày quá khứ vẫn mở form, form sẽ báo cần giờ tương lai). */
function defaultTime(day: Date) {
  const now = Date.now();
  if (day.getTime() === startOfDay(new Date()).getTime()) return toLocalInput(now + 30 * 60000);
  return toLocalInput(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9).getTime());
}

export function CalendarPage({ onGoContent }: { onGoContent: () => void }) {
  const rows = useAllReminders();
  const posts = useScheduledPosts();
  const today = startOfDay(new Date());
  const [view, setView] = useState<View>('month');
  const [selected, setSelected] = useState(today);
  const [kinds, setKinds] = useState<Record<Kind, boolean>>({ reminder: true, post: true, google: true });
  const [account, setAccount] = useState('all');
  const [creating, setCreating] = useState<{ day: Date; at?: number } | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [detail, setDetail] = useState<Occurrence | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const accounts = useMemo(() => [...new Set(rows.map(accountOf))].sort(), [rows]);
  const filtered = useMemo(
    () => (kinds.reminder ? rows.filter((reminder) => account === 'all' || accountOf(reminder) === account) : []),
    [rows, kinds.reminder, account],
  );

  const days = useMemo(() => {
    if (view === 'day') return [selected];
    if (view === 'week') {
      const date = mondayOf(selected);
      return Array.from({ length: 7 }, (_ignored, index) => addDays(date, index));
    }
    const first = mondayOf(new Date(selected.getFullYear(), selected.getMonth(), 1));
    const last = new Date(selected.getFullYear(), selected.getMonth() + 1, 0);
    const count = Math.ceil((Math.round((last.getTime() - first.getTime()) / DAY) + 1) / 7) * 7;
    return Array.from({ length: count }, (_ignored, index) => addDays(first, index));
  }, [view, selected]);
  const shownPosts = useMemo(
    () => (kinds.post && account === 'all' ? posts.entries : []),
    [posts.entries, kinds.post, account],
  );
  const firstDay = days[0] ?? selected;
  const endDay = addDays(days[days.length - 1] ?? selected, 1);
  const google = useGoogleEvents(firstDay, endDay);
  const shownGoogle = useMemo(
    () => (kinds.google && account === 'all' ? google.entries : []),
    [google.entries, kinds.google, account],
  );
  const events = useMemo(
    () => expand([...filtered, ...shownPosts, ...shownGoogle], firstDay, endDay),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, shownPosts, shownGoogle, days],
  );
  /** Sự kiện Google chỉ đọc: không mở hộp sửa nhắc hẹn. */
  const openDetail = (occurrence: Occurrence) => occurrence.reminder.scope !== GOOGLE_SCOPE && setDetail(occurrence);

  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [selected]);

  const periods = {
    month: { unit: 'tháng', title: () => 'Tháng ' + (selected.getMonth() + 1) + ' năm ' + selected.getFullYear() },
    day: { unit: 'ngày', title: () => longDate(selected) },
    week: {
      unit: 'tuần',
      title: () =>
        (days[0] ?? selected).toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric' }) +
        ' – ' +
        (days[6] ?? selected).toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric', year: 'numeric' }),
    },
  };
  const unit = periods[view].unit;
  const title = periods[view].title();

  function shift(dir: number) {
    if (view !== 'month') return setSelected(addDays(selected, dir * (view === 'week' ? 7 : 1)));
    const target = new Date(selected.getFullYear(), selected.getMonth() + dir, 1);
    const max = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    setSelected(new Date(target.getFullYear(), target.getMonth(), Math.min(selected.getDate(), max)));
  }
  function onKey(event: KeyboardEvent) {
    const step =
      view === 'day'
        ? { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }
        : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const delta = (step as Record<string, number>)[event.key];
    if (delta) {
      event.preventDefault();
      refocus.current = true;
      setSelected(addDays(selected, delta));
    }
  }
  function activate(date: Date) {
    if (date.getTime() === selected.getTime()) setCreating({ day: date });
    else setSelected(date);
  }
  const toggle = (kind: Kind) => setKinds((record) => ({ ...record, [kind]: !record[kind] }));

  const selectedEvents = events.get(dayKey(selected)) ?? [];
  const dayEvents = selectedEvents.filter(
    ({ reminder }) => reminder.scope !== GOOGLE_SCOPE && !posts.byEntry.has(reminder.id),
  );
  const dayGoogle = selectedEvents.filter(({ reminder }) => reminder.scope === GOOGLE_SCOPE);
  const dayPosts = selectedEvents.flatMap((occurrence) => {
    const job = posts.byEntry.get(occurrence.reminder.id);
    return job ? [{ occurrence, job }] : [];
  });
  const detailPost = detail && posts.byEntry.get(detail.reminder.id);
  const now = tick;
  const isFired = (occurrence: Occurrence) => occurrence.reminder.done || occurrence.at <= now;
  const ariaRows = Array.from({ length: Math.ceil(days.length / 7) }, (_ignored, index) =>
    days.slice(index * 7, index * 7 + 7),
  );
  const colName = (date: Date) => (view === 'day' ? FULL : SHORT)[(date.getDay() + 6) % 7];
  const headers = view === 'day' ? [selected] : days.slice(0, 7);

  function renderCalendarFilters() {
    return (
      <div className="flex flex-none flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="inline-flex flex-wrap gap-2" role="group" aria-label="Loại sự kiện">
          {(
            [
              ['reminder', 'Nhắc hẹn'],
              ['post', 'Bài đăng'],
              ['google', 'Google Calendar'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={KIND_BTN + KIND_DOT[kind]}
              aria-pressed={kinds[kind]}
              onClick={() => toggle(kind)}
            >
              <i
                className="size-[9px] flex-none rounded-full bg-[var(--dot,#2061de)] opacity-45 group-aria-pressed:opacity-100"
                aria-hidden="true"
              />
              {label}
            </button>
          ))}
        </div>
        <label className="ml-auto flex min-w-0 flex-[0_1_auto] items-center gap-2.5 text-[13px] max-[640px]:ml-0 max-[640px]:w-full max-[640px]:justify-between [&>span]:min-w-[200px]! max-[640px]:[&>span]:min-w-0! max-[640px]:[&>span]:flex-[1_1_auto]!">
          Tài khoản
          <Select value={account} onChange={(event) => setAccount(event.target.value)} disabled={!accounts.length}>
            <option value="all">Tất cả tài khoản</option>
            {accounts.map((value) => (
              <option key={value} value={value}>
                {accountLabel(value)}
              </option>
            ))}
          </Select>
        </label>
      </div>
    );
  }

  function renderDayAgenda() {
    function renderAgendaReminders() {
      return (
        kinds.reminder && (
          <>
            {!dayEvents.length && (
              <p className="m-0 flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-(--line) px-3 py-5 text-center text-[13px] leading-normal text-(--cal-sub) [&_svg]:opacity-60">
                <Icon name="calendar" size={22} />
                {rows.length
                  ? 'Không có nhắc hẹn trong ngày này.'
                  : 'Chưa có nhắc hẹn. Bấm ô ngày đang chọn hoặc nút Tạo nhắc hẹn.'}
              </p>
            )}
            <h3 className={GROUP_TITLE + ' ' + KIND_DOT.reminder}>
              <Icon name="calendar" size={16} />
              Nhắc hẹn
              {dayEvents.length > 0 && (
                <span
                  className={
                    'ml-auto box-border min-w-[22px] rounded-full px-[7px] py-px text-center text-[12px] font-semibold text-(--cal-sub) ' +
                    RAISED
                  }
                >
                  {dayEvents.length}
                </span>
              )}
            </h3>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {dayEvents.map((occurrence) => {
                const fired = isFired(occurrence),
                  acc = accountOf(occurrence.reminder);
                const chips = reminderAccountChips(acc, occurrence.reminder.name);
                const status =
                  (fired ? 'Đã nhắc' : 'Sắp tới') +
                  (occurrence.reminder.repeat ? ' · ' + repeatLabel(occurrence.reminder.repeat) : '');
                return (
                  <li key={occurrence.key} className="block min-w-0">
                    <button
                      type="button"
                      className={
                        "relative box-border flex w-full min-w-0 cursor-pointer flex-col gap-1.5 overflow-hidden rounded-[10px] border border-(--line) bg-transparent py-2.5 pr-3 pl-4 text-left text-[length:inherit]! leading-[inherit]! before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] hover:border-(--blue-line) hover:bg-(--blue-soft) focus-visible:outline-3! focus-visible:outline-offset-2! focus-visible:outline-(--blue)! " +
                        (fired
                          ? 'before:bg-(--muted) [&_time]:opacity-[.78] [&_strong]:opacity-[.78]'
                          : 'before:bg-(--blue)')
                      }
                      onClick={() => setDetail(occurrence)}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <time
                          className="flex-none text-[14px] font-bold tabular-nums"
                          dateTime={new Date(occurrence.at).toISOString()}
                        >
                          {time(occurrence.at)}
                        </time>
                        <strong
                          className="min-w-0 flex-auto overflow-hidden text-[14px] font-semibold text-ellipsis whitespace-nowrap"
                          title={occurrence.reminder.text}
                        >
                          {occurrence.reminder.text}
                        </strong>
                        <em
                          className={
                            'max-w-[45%] flex-none overflow-hidden rounded-full px-2 py-px text-[12px] leading-[1.4] font-semibold not-italic text-ellipsis whitespace-nowrap ' +
                            (fired ? RAISED + ' text-(--cal-sub)' : 'bg-(--blue-soft) text-(--blue)')
                          }
                          title={status}
                        >
                          {status}
                        </em>
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <small className="m-0 self-center text-[12px] font-semibold text-(--cal-sub)">
                          {relativeLabel(occurrence.at, now)}
                        </small>
                        {chips.map((character, index) => (
                          <small
                            key={index}
                            className={
                              'm-0 box-border max-w-full overflow-hidden rounded-full border border-transparent px-2 py-px text-[12px] leading-normal text-ellipsis whitespace-nowrap text-(--cal-sub) ' +
                              RAISED
                            }
                            title={index === chips.length - 1 ? accountLabel(acc) : String(character)}
                          >
                            {character}
                          </small>
                        ))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )
      );
    }

    function renderScheduledPosts() {
      return (
        <section className={NOTE + KIND_DOT.post}>
          <h3 className={GROUP_TITLE}>
            <Icon name="content" size={16} />
            Bài đăng hẹn giờ
          </h3>
          {!dayPosts.length && (
            <p className={NOTE_P}>
              {posts.error ||
                (account === 'all' ? 'Không có bài hẹn trong ngày này.' : 'Bỏ lọc tài khoản để xem bài hẹn.')}
            </p>
          )}
          {dayPosts.map(({ occurrence, job }) => (
            <div key={occurrence.key} className="flex w-full min-w-0 flex-col gap-1.5">
              <button
                type="button"
                className={CHIP + CHIP_ON + ' w-full px-2 py-1 text-[13px]! ' + OUTLINE}
                onClick={() => setDetail(occurrence)}
              >
                {time(occurrence.at)} {occurrence.reminder.text}
              </button>
              <PostTargets job={job} />
            </div>
          ))}
        </section>
      );
    }

    function renderExternalCalendars() {
      return (
        <>
          {kinds.post && (dayPosts.length > 0 || posts.error) && renderScheduledPosts()}
          {kinds.google && (dayGoogle.length > 0 || google.error) && (
            <section className={NOTE + KIND_DOT.google}>
              <h3 className={GROUP_TITLE}>
                <Icon name="calendar" size={16} />
                Google Calendar
              </h3>
              {google.error && <p className={NOTE_P}>{google.error}</p>}
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                {dayGoogle.map((occurrence) => (
                  <li key={occurrence.key}>
                    {time(occurrence.at)} {occurrence.reminder.text}
                    <MeetLink url={google.links.get(occurrence.reminder.id)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      );
    }

    return (
      <aside
        className="flex min-h-0 min-w-0 flex-col gap-3.5 overflow-auto rounded-[14px] border border-(--line) bg-(--surface) p-4.5 shadow-[0_1px_2px_rgba(16,24,40,.05)] [scrollbar-width:thin] max-[900px]:overflow-visible"
        aria-label="Sự kiện trong ngày"
      >
        <h2 className="m-0 text-[18px] leading-[1.3] font-bold capitalize">
          {longDate(selected)}
          {selected.getTime() === today.getTime() && <em className="not-italic text-(--blue)"> · Hôm nay</em>}
        </h2>
        <button
          type="button"
          className={
            ui.btnPrimary +
            ' box-border inline-flex min-h-[38px]! items-center justify-center gap-1.5! self-stretch px-3.5! text-[14px]! font-semibold! ' +
            OUTLINE
          }
          onClick={() => setCreating({ day: selected })}
        >
          <Icon name="plus" size={16} />
          Tạo nhắc hẹn
        </button>
        {renderAgendaReminders()}
        {renderExternalCalendars()}
      </aside>
    );
  }

  return (
    <main
      className={
        'm-0 box-border flex h-dvh min-h-0 w-full max-w-none flex-1 flex-col gap-3 overflow-hidden px-5 py-4 text-(--ink) max-[900px]:h-auto max-[900px]:min-h-screen max-[900px]:overflow-visible max-[900px]:p-3 ' +
        PAGE_VARS
      }
    >
      <header className="flex flex-none flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 max-[900px]:flex-wrap">
          <button
            type="button"
            className={ui.btnSecondary + ' h-[34px]! rounded-lg! px-3.5! text-[14px]!'}
            onClick={() => setSelected(today)}
          >
            Hôm nay
          </button>
          <button
            type="button"
            className={NAV_BTN + ' [&_svg]:rotate-90'}
            aria-label={'Xem ' + unit + ' trước'}
            title={'Xem ' + unit + ' trước'}
            onClick={() => shift(-1)}
          >
            <Icon name="chevron" size={18} />
          </button>
          <button
            type="button"
            className={NAV_BTN + ' [&_svg]:-rotate-90'}
            aria-label={'Xem ' + unit + ' sau'}
            title={'Xem ' + unit + ' sau'}
            onClick={() => shift(1)}
          >
            <Icon name="chevron" size={18} />
          </button>
          <h1
            className="m-0 ml-2.5 text-[22px] font-bold tracking-[-.01em] capitalize max-[900px]:text-[18px]"
            aria-live="polite"
          >
            {title}
          </h1>
        </div>
        <div
          className={
            'ml-auto box-border inline-flex h-10 max-w-full flex-none flex-nowrap items-stretch gap-0.5 overflow-hidden rounded-[10px] border border-(--line) p-[3px] max-[640px]:ml-0 max-[640px]:w-full ' +
            RAISED
          }
          role="group"
          aria-label="Chế độ xem"
        >
          {(['month', 'week', 'day'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={VIEW_BTN}
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {value === 'month' ? 'Tháng' : value === 'week' ? 'Tuần' : 'Ngày'}
            </button>
          ))}
        </div>
      </header>
      {renderCalendarFilters()}
      <div className="grid min-h-0 flex-[1_1_0] grid-cols-[minmax(0,1fr)_320px] items-stretch gap-4 max-[900px]:grid-cols-[minmax(0,1fr)]">
        {view !== 'month' ? (
          <Timeline
            days={days}
            view={view}
            today={today}
            selected={selected}
            events={events}
            now={now}
            isFired={isFired}
            onSelect={setSelected}
            onOpen={(occurrence, date) => {
              setSelected(date);
              openDetail(occurrence);
            }}
            onCreate={(at) => setCreating({ day: startOfDay(new Date(at)), at })}
          />
        ) : (
          <div
            className={'grid grid-rows-[auto] auto-rows-[minmax(88px,1fr)] overflow-auto ' + GRID_BOX}
            role="grid"
            aria-label={title}
            ref={grid}
            onKeyDown={onKey}
          >
            <div role="row" className="grid min-h-0 grid-cols-[repeat(7,minmax(0,1fr))]">
              {headers.map((date) => (
                <div key={dayKey(date)} className={WEEKDAY} role="columnheader">
                  {colName(date)}
                </div>
              ))}
            </div>
            {ariaRows.map((week, wi) => (
              <div role="row" className="grid min-h-0 grid-cols-[repeat(7,minmax(0,1fr))]" key={wi}>
                {week.map((date, di) => {
                  const list = events.get(dayKey(date)) ?? [];
                  const isToday = date.getTime() === today.getTime();
                  const isSel = date.getTime() === selected.getTime();
                  const outside = view === 'month' && date.getMonth() !== selected.getMonth();
                  const max = view === 'month' ? 3 : 8;
                  return (
                    <div
                      role="gridcell"
                      key={dayKey(date)}
                      tabIndex={isSel ? 0 : -1}
                      aria-selected={isSel}
                      {...(isToday && { 'aria-current': 'date' as const })}
                      aria-label={dayCellLabel(date, isToday, list.length, isSel)}
                      className={dayCellClass(di, wi, ariaRows.length, isSel)}
                      onClick={() => activate(date)}
                      onKeyDown={(event) => {
                        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                          event.preventDefault();
                          activate(date);
                        }
                      }}
                    >
                      {renderDayLabel(isToday, outside, date)}
                      {list.slice(0, max).map((occurrence) => (
                        <button
                          type="button"
                          key={occurrence.key}
                          className={
                            'block w-full px-[7px] py-[3px] text-[12px]! leading-[1.35]! max-[900px]:px-1 max-[900px]:py-px max-[900px]:text-[11px]! ' +
                            CHIP +
                            (isFired(occurrence) ? CHIP_DONE : CHIP_ON) +
                            (outside ? ' opacity-60' : '')
                          }
                          title={occurrence.reminder.text}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelected(date);
                            openDetail(occurrence);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.stopPropagation();
                          }}
                        >
                          {time(occurrence.at)} {occurrence.reminder.text}
                        </button>
                      ))}
                      {list.length > max && (
                        <span className="px-[7px] text-[12px] font-semibold text-(--cal-sub)">
                          +{list.length - max} nữa
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
        {renderDayAgenda()}
      </div>
      {creating &&
        createPortal(
          <ReminderForm
            key={creating.at ?? creating.day.getTime()}
            initial={creating.at ? toLocalInput(creating.at) : defaultTime(creating.day)}
            close={() => setCreating(null)}
            add={(entry) => {
              const ok = saveReminders(
                [
                  ...getReminders(),
                  { ...entry, scope: CALENDAR_SCOPE, account: '', name: 'Lịch', id: crypto.randomUUID() },
                ].sort(byTime),
              );
              if (ok) setSelected(startOfDay(new Date(entry.at)));
              return ok;
            }}
          />,
          document.body,
        )}
      {detail &&
        (detailPost ? (
          <PostDetail job={detailPost} at={detail.at} close={() => setDetail(null)} onGoContent={onGoContent} />
        ) : (
          <EventDetail occurrence={detail} fired={isFired(detail)} close={() => setDetail(null)} />
        ))}
    </main>
  );
}

const TL_ROW = 'grid grid-cols-[64px_repeat(var(--tl-cols,7),minmax(0,1fr))]';
// Nhãn giờ và nhãn "giờ hiện tại" (`.tl-hours span` thắng `.tl-now-label` nên dùng chung cỡ/màu chữ).
const HOUR_LABEL =
  'absolute right-2.5 -translate-y-1/2 text-[12.5px] leading-none font-semibold text-(--cal-sub) tabular-nums';
const HOUR_PX = 56,
  MIN_EVENT_PX = 40,
  TOTAL_PX = HOUR_PX * 24;
const minutesOf = (ms: number) => {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
};

function renderDayLabel(isToday: boolean, outside: boolean, date: Date) {
  return (
    <span
      className={
        'flex h-6 min-h-[26px] min-w-6 items-center gap-1.5 self-start rounded-xl text-[13px] font-semibold ' +
        (isToday ? 'bg-[#215ed5] text-(--blue)' : '')
      }
    >
      <b
        className={
          'box-border inline-grid h-[26px] min-w-[26px] place-items-center rounded-full px-0.5 text-[14px] tabular-nums max-[900px]:h-[22px] max-[900px]:min-w-[22px] max-[900px]:text-[12px] ' +
          (outside ? 'font-medium opacity-[.55] ' : 'font-semibold ') +
          (isToday ? 'bg-(--blue) text-white dark:text-[#0b1b33]' : outside ? 'text-(--muted)' : '')
        }
      >
        {date.getDate()}
      </b>
      {isToday && <em className="pr-2 text-[11px] font-semibold not-italic text-white max-[900px]:hidden">Hôm nay</em>}
    </span>
  );
}

/** Xếp sự kiện trùng giờ thành các làn ngang trong từng cụm chồng lấn. */
function layoutDay(list: readonly Occurrence[]) {
  const items = list.map((occurrence) => ({
    occurrence,
    top: Math.min((minutesOf(occurrence.at) / 60) * HOUR_PX, TOTAL_PX - MIN_EVENT_PX),
    lane: 0,
    lanes: 1,
  }));
  let cluster: typeof items = [],
    laneEnds: number[] = [],
    clusterEnd = -1;
  const close = () => {
    for (const it of cluster) it.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };
  for (const it of items) {
    if (it.top >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= it.top);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = it.top + MIN_EVENT_PX;
    it.lane = lane;
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.top + MIN_EVENT_PX);
  }
  close();
  return items;
}

type TimelineProps = {
  days: Date[];
  view: View;
  today: Date;
  selected: Date;
  events: Map<string, Occurrence[]>;
  now: number;
  isFired: (occurrence: Occurrence) => boolean;
  onSelect: (date: Date) => void;
  onOpen: (occurrence: Occurrence, date: Date) => void;
  onCreate: (at: number) => void;
};

/** Trục giờ 00:00–23:59 dùng chung cho chế độ Ngày và Tuần. */
function Timeline({ days, view, today, selected, events, now, isFired, onSelect, onOpen, onCreate }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const hasToday = days.some((date) => date.getTime() === today.getTime());
  const scrollKey = view + (days[0] ? dayKey(days[0]) : '');
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const hour = hasToday ? new Date().getHours() + new Date().getMinutes() / 60 - 1 : 7;
    const head = headRef.current?.offsetHeight ?? 0;
    el.scrollTop = Math.max(0, hour * HOUR_PX - head / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey, hasToday]);
  const nowTop = (minutesOf(now) / 60) * HOUR_PX;
  function renderTimelineGrid() {
    return (
      <div className={view === 'week' ? 'min-w-[720px]' : 'min-w-[260px]'}>
        <div
          ref={headRef}
          className={
            TL_ROW +
            ' sticky top-0 z-3 border-b border-(--line) bg-(--surface) transition-shadow duration-150 motion-reduce:transition-none' +
            (scrolled ? ' shadow-[0_3px_8px_-2px_rgba(16,24,40,.18)]' : '')
          }
        >
          <div className="border-r border-(--line)" aria-hidden="true" />
          {days.map((date) => {
            const isToday = date.getTime() === today.getTime(),
              isSel = date.getTime() === selected.getTime();
            const weekend = date.getDay() === 0 || date.getDay() === 6;
            return (
              <button
                type="button"
                key={dayKey(date)}
                className={
                  'flex min-w-0 cursor-pointer flex-col items-center gap-[3px] border-0 border-r border-(--line) px-1 pt-2 pb-2.5 text-(--ink)! last:border-r-0 focus-visible:outline-3! focus-visible:-outline-offset-4! focus-visible:outline-(--blue)! ' +
                  (isSel ? 'bg-(--blue-soft)' : 'bg-transparent hover:bg-[rgba(32,97,222,.05)]')
                }
                aria-pressed={isSel}
                {...(isToday && { 'aria-current': 'date' as const })}
                aria-label={longDate(date) + (isToday ? ', hôm nay' : '')}
                onClick={() => onSelect(date)}
              >
                <span
                  className={
                    'max-w-full overflow-hidden text-[12px] text-ellipsis whitespace-nowrap ' +
                    (isToday ? 'font-bold text-(--blue)' : 'font-semibold text-(--cal-sub)')
                  }
                >
                  {FULL[(date.getDay() + 6) % 7]}
                </span>
                <b
                  className={
                    'box-border grid h-9 min-w-9 place-items-center rounded-full px-1 text-[20px] tabular-nums ' +
                    (isToday
                      ? 'bg-(--blue) font-bold text-white dark:text-[#0b1b33]'
                      : weekend
                        ? 'font-medium text-(--cal-sub)'
                        : 'font-semibold text-[var(--ink,#101828)]')
                  }
                >
                  {date.getDate()}
                </b>
              </button>
            );
          })}
        </div>
        <div className={TL_ROW} style={{ height: TOTAL_PX }}>
          <div
            className="relative border-r border-(--line) [&>span:first-child]:translate-y-0 [&>span:first-child]:top-1.5!"
            aria-hidden="true"
          >
            {Array.from({ length: 24 }, (_ignored, height) => (
              <span key={height} className={HOUR_LABEL} style={{ top: height * HOUR_PX }}>
                {String(height).padStart(2, '0')}:00
              </span>
            ))}
            {hasToday && (
              <span
                className={HOUR_LABEL + ' z-2 rounded-sm bg-(--cal-now) px-[5px] py-0.5 dark:text-[#2b0a0a]'}
                style={{ top: nowTop }}
              >
                {time(now)}
              </span>
            )}
          </div>
          {days.map((date) => {
            const isToday = date.getTime() === today.getTime();
            return (
              <div
                key={dayKey(date)}
                className={
                  "relative min-w-0 cursor-pointer border-r border-(--line) before:pointer-events-none before:absolute before:inset-0 before:content-[''] before:[-webkit-mask-image:repeating-linear-gradient(to_right,#000_0_4px,transparent_4px_8px)] before:[background:linear-gradient(to_bottom,transparent_27px,var(--cal-half)_27px,var(--cal-half)_28px,transparent_28px)_0_0/100%_56px_repeat-y] before:[mask-image:repeating-linear-gradient(to_right,#000_0_4px,transparent_4px_8px)] last:border-r-0 bg-[image:repeating-linear-gradient(to_bottom,transparent_0,transparent_55px,var(--cal-hour)_55px,var(--cal-hour)_56px),linear-gradient(to_bottom,var(--cal-off)_0,var(--cal-off)_448px,transparent_448px,transparent_1008px,var(--cal-off)_1008px,var(--cal-off)_100%)] " +
                  (isToday ? 'bg-(--cal-today)' : 'hover:bg-[rgba(32,97,222,.04)]')
                }
                onClick={(event) => {
                  if (event.target !== event.currentTarget) return;
                  const vertical = event.clientY - event.currentTarget.getBoundingClientRect().top;
                  const hour = Math.min(23, Math.max(0, Math.floor(vertical / HOUR_PX)));
                  onCreate(new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour).getTime());
                }}
              >
                {layoutDay(events.get(dayKey(date)) ?? []).map(({ occurrence, top, lane, lanes }) => (
                  <button
                    type="button"
                    key={occurrence.key}
                    className={
                      'absolute z-1 my-px box-border flex flex-col justify-center gap-px px-[7px] py-0.5 pr-2 text-[13px]! leading-tight! hover:z-2 focus-visible:z-3 [--dot:#2061de] [&_b]:flex-none [&_b]:text-[13px] [&_b]:font-bold [&_b]:tabular-nums [&_span]:block [&_span]:min-w-0 [&_span]:overflow-hidden [&_span]:text-ellipsis ' +
                      CHIP +
                      (isFired(occurrence)
                        ? ' border border-(--line) border-l-(--cal-sub) bg-[rgba(100,116,139,.14)] font-normal! text-(--cal-sub)! [&_b]:text-(--cal-sub)'
                        : ' border-0 border-l-4 border-l-(--dot) bg-(--blue-soft) font-medium! text-(--ink)! [&_b]:text-(--blue)')
                    }
                    title={time(occurrence.at) + ' ' + occurrence.reminder.text}
                    style={{
                      top,
                      height: MIN_EVENT_PX - 2,
                      left: 'calc(' + (lane / lanes) * 100 + '% + 2px)',
                      width: 'calc(' + 100 / lanes + '% - 4px)',
                    }}
                    onClick={() => onOpen(occurrence, date)}
                  >
                    <b>{time(occurrence.at)}</b>
                    <span>{occurrence.reminder.text}</span>
                  </button>
                ))}
                {isToday && (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-2 h-0 border-t-2 border-(--cal-now) before:absolute before:-top-[7px] before:-left-1.5 before:size-3 before:rounded-full before:bg-(--cal-now) before:shadow-[0_0_0_2px_var(--surface,#fff)] before:content-['']"
                    style={{ top: nowTop }}
                    aria-hidden="true"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className={'flex flex-col overflow-hidden ' + GRID_BOX + (view === 'day' ? ' [--tl-cols:1]' : '')}
      role="group"
      aria-label={view === 'day' ? 'Lịch theo giờ trong ngày' : 'Lịch theo giờ trong tuần'}
    >
      <div
        className="min-h-0 flex-[1_1_0] overflow-auto [scrollbar-width:thin]"
        ref={scroller}
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      >
        {renderTimelineGrid()}
      </div>
    </div>
  );
}

function EventDetail({
  occurrence: { at, reminder: record },
  fired,
  close,
}: {
  occurrence: Occurrence;
  fired: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className={ui.dialog + ' w-[min(440px,calc(100%_-_32px))]! focus:outline-none focus-visible:outline-none'}
      onCancel={close}
      onClose={close}
      aria-labelledby="calendar-detail-title"
    >
      <h2 id="calendar-detail-title">Nhắc hẹn</h2>
      <p className="m-0 mb-3 text-[15px] [overflow-wrap:anywhere]">{record.text}</p>
      <dl className="m-0 mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px] [&_dd]:m-0 [&_dt]:text-[var(--muted,#667085)]">
        <dt>Thời gian</dt>
        <dd>{new Date(at).toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short' })}</dd>
        <dt>Trạng thái</dt>
        <dd>{fired ? 'Đã nhắc' : 'Sắp tới'}</dd>
        {record.repeat && (
          <>
            <dt>Lặp lại</dt>
            <dd>{repeatLabel(record.repeat)} (xóa sẽ xóa cả chuỗi lặp)</dd>
          </>
        )}
        <dt>Hội thoại</dt>
        <dd>{record.name}</dd>
        <dt>Tài khoản</dt>
        <dd>{accountLabel(accountOf(record))}</dd>
      </dl>
      <div className={ui.dialogActions + ' mt-1 flex-wrap items-center gap-2 [&_svg]:flex-none'}>
        <button
          type="button"
          className={ui.btnSecondary + ' ' + DETAIL_BTN}
          onClick={() => {
            openCalendar({ text: record.text, at, repeat: record.repeat }, '', '');
          }}
        >
          Thêm vào Google Calendar
        </button>
        <button
          type="button"
          className={ui.btnSecondary + ' ' + DETAIL_BTN}
          onClick={() => {
            if (saveReminders(getReminders().filter((reminder) => reminder.id !== record.id))) close();
          }}
        >
          <Icon name="trash" size={16} />
          Xóa trên máy
        </button>
        <button
          type="button"
          className={
            ui.btnPrimary + ' border-transparent! bg-(--blue)! text-white! hover:brightness-[.92]! ' + DETAIL_BTN
          }
          onClick={() => dialog.current?.close()}
        >
          Đóng
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

export default CalendarPage;
