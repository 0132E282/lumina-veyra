import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/Icon";
import { Select } from "@/components/Select";
import { openCalendar, ReminderForm } from "@/features/inbox/Reminders";
import { byTime, getReminders, saveReminders, useAllReminders, type Reminder } from "@/features/inbox/reminderStore";

/**
 * Nguồn dữ liệu: nhắc hẹn Lumina lưu cục bộ (localStorage `veyra.reminders.v1`, xem reminderStore).
 * Bài đăng hẹn giờ: chưa có nơi lưu (bản nháp xuất bản chỉ giữ trong phiên và không có giờ hẹn) nên chưa hiển thị.
 * Google Calendar: chỉ mở link template cho từng sự kiện, không đọc/ghi bằng API.
 */
type View = "month" | "week" | "day";
type Occurrence = { key: string; at: number; reminder: Reminder };
type Kind = "reminder" | "post" | "google";

const CALENDAR_SCOPE = "lumina:calendar";
const NO_ACCOUNT = "__none";
const SHORT = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const FULL = ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy", "Chủ nhật"];
const DAY = 86400000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayKey = (d: Date) => d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate();
const mondayOf = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const time = (ms: number) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const longDate = (d: Date) => d.toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "numeric", year: "numeric" });
const accountOf = (r: Reminder) => r.account || NO_ACCOUNT;
const accountLabel = (id: string) => id === NO_ACCOUNT ? "Tạo từ Lịch (không gắn tài khoản)" : id.replace(/-/g, " · ");
const repeatLabel = (r?: string) => r === "DAILY" ? "Hằng ngày" : r === "WEEKLY" ? "Hằng tuần" : "";
/** Mốc tương đối so với giờ hiện tại, tính từ `at`; không lưu vào dữ liệu. */
function relativeLabel(at: number, now: number) {
  const diff = at - now, mins = Math.floor(Math.abs(diff) / 60000);
  if (mins < 1) return "ngay bây giờ";
  const span = mins < 60 ? mins + " phút" : mins < 1440 ? Math.floor(mins / 60) + " giờ" : Math.floor(mins / 1440) + " ngày";
  return diff > 0 ? "sau " + span : span + " trước";
}

/** Nhắc hẹn lặp chỉ lưu lần tới, các lần sau được suy ra từ đó. */
function expand(rows: readonly Reminder[], from: Date, to: Date): Map<string, Occurrence[]> {
  const out = new Map<string, Occurrence[]>();
  const push = (r: Reminder, at: number, n: number) => {
    const k = dayKey(new Date(at));
    const list = out.get(k) ?? [];
    list.push({ key: r.id + ":" + n, at, reminder: r });
    out.set(k, list);
  };
  const end = to.getTime();
  for (const r of rows) {
    if (!r.repeat || r.done) { if (r.at >= from.getTime() && r.at < end) push(r, r.at, 0); continue; }
    const step = r.repeat === "WEEKLY" ? 7 : 1;
    const date = new Date(r.at);
    for (let n = 0; date.getTime() < end && n < 400; n++, date.setDate(date.getDate() + step)) {
      if (date.getTime() >= from.getTime()) push(r, date.getTime(), n);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at);
  return out;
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
  const today = startOfDay(new Date());
  const [view, setView] = useState<View>("month");
  const [selected, setSelected] = useState(today);
  const [kinds, setKinds] = useState<Record<Kind, boolean>>({ reminder: true, post: true, google: true });
  const [account, setAccount] = useState("all");
  const [creating, setCreating] = useState<{ day: Date; at?: number } | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [detail, setDetail] = useState<Occurrence | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const accounts = useMemo(() => [...new Set(rows.map(accountOf))].sort(), [rows]);
  const filtered = useMemo(() => kinds.reminder ? rows.filter(r => account === "all" || accountOf(r) === account) : [], [rows, kinds.reminder, account]);

  const days = useMemo(() => {
    if (view === "day") return [selected];
    if (view === "week") { const s = mondayOf(selected); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
    const first = mondayOf(new Date(selected.getFullYear(), selected.getMonth(), 1));
    const last = new Date(selected.getFullYear(), selected.getMonth() + 1, 0);
    const count = Math.ceil((Math.round((last.getTime() - first.getTime()) / DAY) + 1) / 7) * 7;
    return Array.from({ length: count }, (_, i) => addDays(first, i));
  }, [view, selected]);
  const events = useMemo(() => expand(filtered, days[0] ?? selected, addDays(days[days.length - 1] ?? selected, 1)), [filtered, days]);

  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [selected]);

  const title = view === "month" ? "Tháng " + (selected.getMonth() + 1) + " năm " + selected.getFullYear()
    : view === "day" ? longDate(selected)
    : (days[0] ?? selected).toLocaleDateString("vi-VN", { day: "numeric", month: "numeric" }) + " – " + (days[6] ?? selected).toLocaleDateString("vi-VN", { day: "numeric", month: "numeric", year: "numeric" });
  const unit = view === "month" ? "tháng" : view === "week" ? "tuần" : "ngày";

  function shift(dir: number) {
    if (view !== "month") return setSelected(addDays(selected, dir * (view === "week" ? 7 : 1)));
    const target = new Date(selected.getFullYear(), selected.getMonth() + dir, 1);
    const max = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    setSelected(new Date(target.getFullYear(), target.getMonth(), Math.min(selected.getDate(), max)));
  }
  function onKey(e: KeyboardEvent) {
    const step = view === "day" ? { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 } : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const delta = (step as Record<string, number>)[e.key];
    if (delta) { e.preventDefault(); refocus.current = true; setSelected(addDays(selected, delta)); }
  }
  function activate(d: Date) {
    if (d.getTime() === selected.getTime()) setCreating({ day: d });
    else setSelected(d);
  }
  const toggle = (k: Kind) => setKinds(v => ({ ...v, [k]: !v[k] }));

  const dayEvents = events.get(dayKey(selected)) ?? [];
  const now = tick;
  const isFired = (o: Occurrence) => o.reminder.done || o.at <= now;
  const ariaRows = Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const colName = (d: Date) => (view === "day" ? FULL : SHORT)[(d.getDay() + 6) % 7];
  const headers = view === "day" ? [selected] : days.slice(0, 7);

  return <main className="calendar-page">
    <header className="calendar-toolbar">
      <div className="calendar-nav">
        <button type="button" className="chat-secondary-button" onClick={() => setSelected(today)}>Hôm nay</button>
        <button type="button" className="calendar-prev" aria-label={"Xem " + unit + " trước"} title={"Xem " + unit + " trước"} onClick={() => shift(-1)}><Icon name="chevron" size={18} /></button>
        <button type="button" className="calendar-next" aria-label={"Xem " + unit + " sau"} title={"Xem " + unit + " sau"} onClick={() => shift(1)}><Icon name="chevron" size={18} /></button>
        <h1 aria-live="polite">{title}</h1>
      </div>
      <div className="calendar-views" role="group" aria-label="Chế độ xem">
        {(["month", "week", "day"] as const).map(v => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === "month" ? "Tháng" : v === "week" ? "Tuần" : "Ngày"}</button>)}
      </div>
    </header>
    <div className="calendar-filters">
      <div role="group" aria-label="Loại sự kiện">
        <button type="button" className="kind-reminder" aria-pressed={kinds.reminder} onClick={() => toggle("reminder")}><i aria-hidden="true" />Nhắc hẹn</button>
        <button type="button" className="kind-post" aria-pressed={kinds.post} onClick={() => toggle("post")}><i aria-hidden="true" />Bài đăng</button>
        <button type="button" className="kind-google" aria-pressed={kinds.google} onClick={() => toggle("google")}><i aria-hidden="true" />Google Calendar</button>
      </div>
      <label>Tài khoản
        <Select value={account} onChange={e => setAccount(e.target.value)} disabled={!accounts.length}>
          <option value="all">Tất cả tài khoản</option>
          {accounts.map(a => <option key={a} value={a}>{accountLabel(a)}</option>)}
        </Select>
      </label>
    </div>
    <div className="calendar-body">
      {view !== "month" ? <Timeline days={days} view={view} today={today} selected={selected} events={events} now={now} isFired={isFired}
        onSelect={setSelected} onOpen={(o, d) => { setSelected(d); setDetail(o); }} onCreate={at => setCreating({ day: startOfDay(new Date(at)), at })} />
      : <div className={"calendar-grid " + view} role="grid" aria-label={title} ref={grid} onKeyDown={onKey}>
        <div role="row" className="calendar-weekdays">
          {headers.map(d => <div key={dayKey(d)} role="columnheader">{colName(d)}</div>)}
        </div>
        {ariaRows.map((week, wi) => <div role="row" className="calendar-week" key={wi}>
          {week.map(d => {
            const list = events.get(dayKey(d)) ?? [];
            const isToday = d.getTime() === today.getTime();
            const isSel = d.getTime() === selected.getTime();
            const outside = view === "month" && d.getMonth() !== selected.getMonth();
            const max = view === "month" ? 3 : 8;
            return <div role="gridcell" key={dayKey(d)} tabIndex={isSel ? 0 : -1} aria-selected={isSel}
              aria-current={isToday ? "date" : undefined}
              aria-label={longDate(d) + (isToday ? ", hôm nay" : "") + ", " + (list.length ? list.length + " nhắc hẹn" : "không có nhắc hẹn") + (isSel ? ". Nhấn Enter để tạo nhắc hẹn" : "")}
              className={"calendar-cell" + (isToday ? " today" : "") + (isSel ? " selected" : "") + (outside ? " outside" : "")}
              onClick={() => activate(d)}
              onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); activate(d); } }}>
              <span className="calendar-date"><b>{d.getDate()}</b>{isToday && <em>Hôm nay</em>}</span>
              {list.slice(0, max).map(o => <button type="button" key={o.key} className={"calendar-chip" + (isFired(o) ? " done" : "")} title={o.reminder.text}
                onClick={e => { e.stopPropagation(); setSelected(d); setDetail(o); }}
                onKeyDown={e => { if (e.key === "Enter") e.stopPropagation(); }}>{time(o.at)} {o.reminder.text}</button>)}
              {list.length > max && <span className="calendar-more">+{list.length - max} nữa</span>}
            </div>;
          })}
        </div>)}
      </div>}
      <aside className="calendar-day" aria-label="Sự kiện trong ngày">
        <h2>{longDate(selected)}{selected.getTime() === today.getTime() && <em> · Hôm nay</em>}</h2>
        <button type="button" className="button button-primary" onClick={() => setCreating({ day: selected })}><Icon name="plus" size={16} />Tạo nhắc hẹn</button>
        {kinds.reminder && <>
          {!dayEvents.length && <p className="calendar-empty"><Icon name="calendar" size={22} />{rows.length ? "Không có nhắc hẹn trong ngày này." : "Chưa có nhắc hẹn. Bấm ô ngày đang chọn hoặc nút Tạo nhắc hẹn."}</p>}
          <h3 className="calendar-group-title kind-reminder"><Icon name="calendar" size={16} />Nhắc hẹn{dayEvents.length > 0 && <span>{dayEvents.length}</span>}</h3>
          <ul>
            {dayEvents.map(o => {
              const fired = isFired(o), acc = accountOf(o.reminder);
              const [channel, ...rest] = acc === NO_ACCOUNT ? [] : acc.split("-");
              const chips = [o.reminder.name, channel && channel.charAt(0).toUpperCase() + channel.slice(1), rest.length ? rest.join(" · ") : acc === NO_ACCOUNT ? "Từ Lịch" : ""].filter(Boolean);
              const status = (fired ? "Đã nhắc" : "Sắp tới") + (o.reminder.repeat ? " · " + repeatLabel(o.reminder.repeat) : "");
              return <li key={o.key}><button type="button" className={"calendar-item" + (fired ? " done" : "")} onClick={() => setDetail(o)}>
                <span className="calendar-item-head">
                  <time dateTime={new Date(o.at).toISOString()}>{time(o.at)}</time>
                  <strong title={o.reminder.text}>{o.reminder.text}</strong>
                  <em className="calendar-badge" title={status}>{status}</em>
                </span>
                <span className="calendar-item-meta">
                  <small className="calendar-rel">{relativeLabel(o.at, now)}</small>
                  {chips.map((c, i) => <small key={i} className="calendar-meta-chip" title={i === chips.length - 1 ? accountLabel(acc) : String(c)}>{c}</small>)}
                </span>
              </button></li>;
            })}
          </ul>
        </>}
        {kinds.post && <section className="calendar-note kind-post">
          <h3><Icon name="content" size={16} />Bài đăng hẹn giờ</h3>
          <p>Chưa có bài đăng nào được hẹn giờ. Bản nháp ở trang Nội dung chỉ giữ trong phiên và chưa có giờ đăng.</p>
          <button type="button" className="chat-secondary-button" onClick={onGoContent}>Đi tới trang Nội dung</button>
        </section>}
        {kinds.google && <section className="calendar-note kind-google">
          <h3><Icon name="calendar" size={16} />Google Calendar</h3>
          <p>Lumina chưa đọc lịch từ Google Calendar. Mở một nhắc hẹn và chọn Thêm vào Google Calendar để tạo sự kiện trên Google.</p>
        </section>}
        <small className="calendar-source">Nhắc hẹn lưu trên máy này, chỉ có hiệu lực trong Lumina.</small>
      </aside>
    </div>
    {creating && createPortal(<ReminderForm key={creating.at ?? creating.day.getTime()} initial={creating.at ? toLocalInput(creating.at) : defaultTime(creating.day)} close={() => setCreating(null)}
      add={entry => { const ok = saveReminders([...getReminders(), { ...entry, scope: CALENDAR_SCOPE, account: "", name: "Lịch", id: crypto.randomUUID() }].sort(byTime)); if (ok) setSelected(startOfDay(new Date(entry.at))); return ok; }} />, document.body)}
    {detail && <EventDetail occurrence={detail} fired={isFired(detail)} close={() => setDetail(null)} />}
  </main>;
}

const HOUR_PX = 56, MIN_EVENT_PX = 40, TOTAL_PX = HOUR_PX * 24;
const minutesOf = (ms: number) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/** Xếp sự kiện trùng giờ thành các làn ngang trong từng cụm chồng lấn. */
function layoutDay(list: readonly Occurrence[]) {
  const items = list.map(o => ({ o, top: Math.min(minutesOf(o.at) / 60 * HOUR_PX, TOTAL_PX - MIN_EVENT_PX), lane: 0, lanes: 1 }));
  let cluster: typeof items = [], laneEnds: number[] = [], clusterEnd = -1;
  const close = () => { for (const it of cluster) it.lanes = laneEnds.length; cluster = []; laneEnds = []; };
  for (const it of items) {
    if (it.top >= clusterEnd) close();
    let lane = laneEnds.findIndex(end => end <= it.top);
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
  days: Date[]; view: View; today: Date; selected: Date; events: Map<string, Occurrence[]>; now: number;
  isFired: (o: Occurrence) => boolean; onSelect: (d: Date) => void; onOpen: (o: Occurrence, d: Date) => void; onCreate: (at: number) => void;
};

/** Trục giờ 00:00–23:59 dùng chung cho chế độ Ngày và Tuần. */
function Timeline({ days, view, today, selected, events, now, isFired, onSelect, onOpen, onCreate }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const hasToday = days.some(d => d.getTime() === today.getTime());
  const scrollKey = view + (days[0] ? dayKey(days[0]) : "");
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const hour = hasToday ? new Date().getHours() + new Date().getMinutes() / 60 - 1 : 7;
    const head = el.querySelector<HTMLElement>(".tl-head")?.offsetHeight ?? 0;
    el.scrollTop = Math.max(0, hour * HOUR_PX - head / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey, hasToday]);
  const nowTop = minutesOf(now) / 60 * HOUR_PX;
  return <div className={"calendar-grid timeline " + view} role="group" aria-label={view === "day" ? "Lịch theo giờ trong ngày" : "Lịch theo giờ trong tuần"}>
    <div className="tl-scroll" ref={scroller} onScroll={e => setScrolled(e.currentTarget.scrollTop > 0)}>
      <div className="tl-inner">
        <div className={"tl-head tl-row" + (scrolled ? " scrolled" : "")}>
          <div className="tl-corner" aria-hidden="true" />
          {days.map(d => {
            const isToday = d.getTime() === today.getTime(), isSel = d.getTime() === selected.getTime();
            const weekend = d.getDay() === 0 || d.getDay() === 6;
            return <button type="button" key={dayKey(d)} className={"tl-day" + (isToday ? " today" : "") + (isSel ? " selected" : "") + (weekend ? " weekend" : "")}
              aria-pressed={isSel} aria-current={isToday ? "date" : undefined} aria-label={longDate(d) + (isToday ? ", hôm nay" : "")} onClick={() => onSelect(d)}>
              <span>{FULL[(d.getDay() + 6) % 7]}</span><b>{d.getDate()}</b>
            </button>;
          })}
        </div>
        <div className="tl-body tl-row" style={{ height: TOTAL_PX }}>
          <div className="tl-hours" aria-hidden="true">
            {Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR_PX }}>{String(h).padStart(2, "0")}:00</span>)}
            {hasToday && <span className="tl-now-label" style={{ top: nowTop }}>{time(now)}</span>}
          </div>
          {days.map(d => {
            const isToday = d.getTime() === today.getTime();
            return <div key={dayKey(d)} className={"tl-col" + (isToday ? " today" : "")}
              onClick={e => {
                if (e.target !== e.currentTarget) return;
                const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                const hour = Math.min(23, Math.max(0, Math.floor(y / HOUR_PX)));
                onCreate(new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime());
              }}>
              {layoutDay(events.get(dayKey(d)) ?? []).map(({ o, top, lane, lanes }) => <button type="button" key={o.key}
                className={"calendar-chip tl-event kind-reminder" + (isFired(o) ? " done" : "")} title={time(o.at) + " " + o.reminder.text}
                style={{ top, height: MIN_EVENT_PX - 2, left: "calc(" + (lane / lanes * 100) + "% + 2px)", width: "calc(" + (100 / lanes) + "% - 4px)" }}
                onClick={() => onOpen(o, d)}><b>{time(o.at)}</b><span>{o.reminder.text}</span></button>)}
              {isToday && <div className="tl-now" style={{ top: nowTop }} aria-hidden="true" />}
            </div>;
          })}
        </div>
      </div>
    </div>
  </div>;
}

function EventDetail({ occurrence: { at, reminder: r }, fired, close }: { occurrence: Occurrence; fired: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(<dialog ref={dialog} className="key-dialog calendar-detail" onCancel={close} onClose={close} aria-labelledby="calendar-detail-title">
    <h2 id="calendar-detail-title">Nhắc hẹn</h2>
    <p className="calendar-detail-text">{r.text}</p>
    <dl>
      <dt>Thời gian</dt><dd>{new Date(at).toLocaleString("vi-VN", { dateStyle: "full", timeStyle: "short" })}</dd>
      <dt>Trạng thái</dt><dd>{fired ? "Đã nhắc" : "Sắp tới"}</dd>
      {r.repeat && <><dt>Lặp lại</dt><dd>{repeatLabel(r.repeat)} (xóa sẽ xóa cả chuỗi lặp)</dd></>}
      <dt>Hội thoại</dt><dd>{r.name}</dd>
      <dt>Tài khoản</dt><dd>{accountLabel(accountOf(r))}</dd>
    </dl>
    <div className="key-dialog-actions">
      <button type="button" className="chat-secondary-button" onClick={() => { openCalendar({ text: r.text, at, repeat: r.repeat }, "", ""); }}>Thêm vào Google Calendar</button>
      <button type="button" className="chat-secondary-button" onClick={() => { if (saveReminders(getReminders().filter(x => x.id !== r.id))) close(); }}><Icon name="trash" size={16} />Xóa trên máy</button>
      <button type="button" className="button button-primary" onClick={() => dialog.current?.close()}>Đóng</button>
    </div>
  </dialog>, document.body);
}

export default CalendarPage;
