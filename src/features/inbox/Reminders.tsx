import { QuickTarget } from '@/features/inbox/ConversationTools';
import { createPortal } from "react-dom";
import { useContext, useRef, useState, useEffect, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { Icon } from '@/components/Icon';
import { getReminders, subscribeReminders, saveReminders, advance, byTime, type Reminder } from '@/features/inbox/reminderStore';
import { Select } from "@/components/Select";

const subscribe = subscribeReminders;
const snapshot = getReminders;
const save = saveReminders;

// One timer for all accounts, including when the user is outside the inbox.
export function ReminderScheduler() {
  useEffect(() => {
    let timer = 0;
    function schedule() {
      clearTimeout(timer);
      const now = Date.now();
      const due = getReminders().filter(r => !r.done && r.at <= now);
      if (due.length) {
        if (!save(getReminders().map(r => advance(r, now)).sort(byTime))) return;
        for (const r of due) {
          const sender = 'Nhắc hẹn · ' + r.name;
          const fallback = () => showChatNotice(sender + ' — ' + r.text);
          if (isTauri()) void invoke('notifications_message', { accountId: r.account, eventId: r.id, sender, text: r.text }).catch(fallback);
          else fallback();
        }
        return;
      }
      const next = getReminders().find(r => !r.done);
      if (next) timer = window.setTimeout(schedule, Math.min(next.at - now, 2147483647));
    }
    const off = subscribe(schedule);
    schedule();
    window.addEventListener('focus', schedule);
    return () => { off(); clearTimeout(timer); window.removeEventListener('focus', schedule); };
  }, []);
  return null;
}

export function Reminders({ scope, name, account }: { scope: string; name: string; account: string }) {
  const rows = useSyncExternalStore(subscribe, snapshot).filter(r => r.scope === scope);
  const [create, setCreate] = useState(false);
  const quick = useContext(QuickTarget);
  const list = useRef<HTMLDialogElement>(null);
  const upcoming = rows.filter(r => !r.done);
  const fired = rows.filter(r => r.done);
  const count = upcoming.length;
  const summary = [count && count + ' sắp tới', fired.length && fired.length + ' đã nhắc'].filter(Boolean).join(' · ');
  const start = () => setCreate(true);
  const item = (r: Reminder) => {
    const date = new Date(r.at);
    return <article key={r.id}>
          <time dateTime={date.toISOString()}><span>Tháng {date.getMonth()+1}</span>{date.getDate()}</time>
          <div><strong>{r.text}</strong><small>{r.done && 'Đã nhắc · '}{date.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</small>
            {r.repeat && <small>{r.repeat === 'DAILY' ? 'Hằng ngày' : 'Hằng tuần'}</small>}
          </div>
          <button aria-label="Xóa nhắc hẹn" title="Xóa trên máy" onClick={() => save(getReminders().filter(x => x.id !== r.id))}><Icon name="trash" size={16} /></button>
        </article>;
};
  return <section className="chat-reminders">
    {quick && createPortal(<button type="button" className="conversation-chat-input-tool quick-reminder"
      aria-label="Tạo nhắc hẹn" title="Tạo nhắc hẹn" aria-haspopup="dialog" onClick={start}>
      <Icon name="calendar" size={19} />
    </button>, quick)}
    <h3><button type="button" className="reminders-open" aria-haspopup="dialog" onClick={() => rows.length ? list.current?.showModal() : start()}>
      <Icon name="calendar" size={18} />Nhắc hẹn ({count}){fired.length > 0 && <small> · {fired.length} đã nhắc</small>}
    </button>
      <button type="button" aria-label="Thêm nhắc hẹn" title="Thêm nhắc hẹn" onClick={start}><Icon name="plus" size={19} /></button>
    </h3>
    {create && createPortal(<ReminderForm close={() => setCreate(false)} add={entry =>
      save([...getReminders(), { ...entry, scope, account, name, id: crypto.randomUUID() }].sort(byTime))
    } />, document.body)}
    {createPortal(<dialog ref={list} className="key-dialog chat-reminders reminder-list" aria-label="Nhắc hẹn">
      <header><h2>Nhắc hẹn{summary && <small> · {summary}</small>}</h2><button aria-label="Đóng" onClick={() => list.current?.close()}><Icon name="close" /></button></header>
      {!rows.length && <p>Chưa có nhắc hẹn.</p>}
      {upcoming.map(item)}
      {fired.length > 0 && <h3 className="reminder-group">Đã nhắc</h3>}
      {fired.map(item)}
      <button className="reminder-add" onClick={start}><Icon name="plus" size={16} />Tạo nhắc hẹn</button>
    </dialog>, document.body)}
  </section>;
}

export type Entry = Pick<Reminder, 'text' | 'at' | 'repeat'>;
export function openCalendar({ text, at, repeat }: Entry, account: string, guests: string) {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const params = new URLSearchParams({ text, dates: stamp(at) + '/' + stamp(at + 1800000) });
  if (repeat) params.set('recur', 'RRULE:FREQ=' + repeat);
  if (account) params.set('authuser', account);
  if (guests) params.set('add', guests);
  const calendar = params.toString();
  if (isTauri()) {
    void invoke('open_personal_service', { service: 'google_calendar', calendar })
      .catch(() => showChatNotice('Đã lưu trên máy nhưng không mở được Google Calendar.'));
  } else window.open('https://calendar.google.com/calendar/render?action=TEMPLATE&' + calendar, '_blank', 'noopener,noreferrer');
}

function preset(minutes: number) {
  const date = new Date(Date.now() + minutes * 60000);
  if (!minutes) { date.setDate(date.getDate()+1); date.setHours(9,0); }
  return new Date(date.getTime() - date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export function ReminderForm({ add, close, initial }: { add: (entry: Entry) => boolean; close: () => void; initial?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [when, setWhen] = useState(() => initial ?? preset(30));
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="reminder-form" ref={dialog} onCancel={close} aria-labelledby="reminder-title">
    <form onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const entry = { text: String(data.get('text')).trim(), at: new Date(when).getTime(), repeat: String(data.get('repeat')) };
      if (!entry.text || !Number.isFinite(entry.at) || entry.at <= Date.now()) return setError('Nhập nội dung và chọn thời gian trong tương lai.');
      if (!add(entry)) return setError('Không lưu được nhắc hẹn.');
      if (google) {
        const account = String(data.get('account') ?? '').trim();
        const guests = String(data.get('guests') ?? '').split(',').map(email => email.trim()).filter(Boolean).join(',');
        openCalendar(entry, account, guests);
      }
      close();
    }}>
      <header><h2 id="reminder-title">Tạo nhắc hẹn</h2><button type="button" aria-label="Đóng" onClick={close}><Icon name="close" /></button></header>
      <label>Nội dung<textarea autoFocus name="text" placeholder="Nhập nội dung hoặc liên kết" required maxLength={200} rows={4} /></label>
      <div className="time-presets">{[15,30,0].map(n => <button key={n} type="button" aria-pressed={when === preset(n)} onClick={() => setWhen(preset(n))}>{n ? n + ' phút nữa' : '9:00 ngày mai'}</button>)}</div>
      <label>Thời gian nhắc<input type="datetime-local" required value={when} onChange={e => setWhen(e.target.value)} /></label>
      <label>Lặp lại<Select name="repeat"><option value="">Không lặp lại</option><option value="DAILY">Hằng ngày</option><option value="WEEKLY">Hằng tuần</option></Select></label>
      <div className="reminder-delivery">
        <strong>Nhắc riêng trong ứng dụng</strong>
        <label className="calendar-choice">Thêm vào Google Calendar
          <input type="checkbox" role="switch" checked={google} onChange={e => setGoogle(e.target.checked)} />
        </label>
      </div>
      {google && <>
        <label>Email tài khoản Google (tùy chọn)
          <input type="email" name="account" maxLength={254} placeholder="Dùng tài khoản mặc định" />
        </label>
        <label>Email khách mời (tùy chọn)
          <input type="email" multiple name="guests" maxLength={500} placeholder="Nhập các email cách nhau bằng dấu phẩy" />
        </label>
        <small>Kiểm tra tài khoản và khách mời rồi bấm Lưu trên Google Calendar. Lịch và nhắc hẹn trong ứng dụng độc lập với nhau.</small>
      </>}
      {error && <span role="alert">{error}</span>}
      <footer><button type="button" className="chat-secondary-button" onClick={close}>Hủy</button><button className="button button-primary">Tạo nhắc hẹn</button></footer>
    </form>
  </dialog>;
}
