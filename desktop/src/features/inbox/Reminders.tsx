import { appConfig } from '../../shared/config.ts';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { QuickTarget } from '@/features/inbox/ConversationTools';
import {
  advance,
  byTime,
  getReminders,
  saveReminders,
  subscribeReminders,
  type Reminder,
} from '@/features/inbox/reminderStore';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const iconBtn =
  'grid size-8 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-inherit hover:bg-(--blue-soft) hover:text-(--blue)';
const listHead =
  'm-0 flex items-center justify-between gap-2.5 px-2 text-sm font-medium group-data-[customer]/customer:min-h-[38px] group-data-[customer]/customer:px-1';
const field = 'grid gap-2 font-medium';
const control =
  '[&_:is(textarea,select,input[type=datetime-local],input[type=email])]:min-h-[46px] [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:w-full [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:min-w-0 [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:rounded-[9px] [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:border [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:border-(--line) [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:bg-(--surface) [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:p-3 [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:font-[inherit] [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:font-normal [&_:is(textarea,select,input[type=datetime-local],input[type=email])]:text-inherit [&_:is(textarea,select,input[type=datetime-local],input[type=email]):focus-visible]:border-(--blue) [&_:is(textarea,select,input[type=datetime-local],input[type=email]):focus-visible]:shadow-[0_0_0_2px_var(--blue-soft)] [&_:is(textarea,select,input[type=datetime-local],input[type=email]):focus-visible]:outline-none';
const footBtn = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-5 text-base font-semibold';

const subscribe = subscribeReminders;
const snapshot = getReminders;
const save = saveReminders;

// One timer for all accounts, including when the user is outside the inbox.
function notifyReminders(due: Reminder[]) {
  for (const reminder of due) {
    const sender = 'Nhắc hẹn · ' + reminder.name;
    const fallback = () => showChatNotice(sender + ' — ' + reminder.text);
    if (isTauri())
      void invoke('notifications_message', {
        accountId: reminder.account,
        eventId: reminder.id,
        sender,
        text: reminder.text,
      }).catch(fallback);
    else fallback();
  }
}

function fireDueReminders(due: Reminder[], now: number) {
  const updated = getReminders()
    .map((reminder) => advance(reminder, now))
    .sort(byTime);
  if (save(updated)) notifyReminders(due);
}

export function ReminderScheduler() {
  useEffect(() => {
    let timer = 0;
    function schedule() {
      clearTimeout(timer);
      const now = Date.now();
      const due = getReminders().filter((reminder) => !reminder.done && reminder.at <= now);
      if (due.length) {
        fireDueReminders(due, now);
        return;
      }
      const next = getReminders().find((reminder) => !reminder.done);
      if (next) timer = window.setTimeout(schedule, Math.min(next.at - now, 2147483647));
    }
    const off = subscribe(schedule);
    schedule();
    window.addEventListener('focus', schedule);
    return () => {
      off();
      clearTimeout(timer);
      window.removeEventListener('focus', schedule);
    };
  }, []);
  return null;
}

export function Reminders({ scope, name, account }: { scope: string; name: string; account: string }) {
  const reminders = useSyncExternalStore(subscribe, snapshot);
  const [create, setCreate] = useState(false);
  const quick = useContext(QuickTarget);
  const list = useRef<HTMLDialogElement>(null);
  const upcoming: Reminder[] = [],
    fired: Reminder[] = [];
  for (const reminder of reminders) {
    if (reminder.scope === scope) (reminder.done ? fired : upcoming).push(reminder);
  }
  const total = upcoming.length + fired.length;
  const count = upcoming.length;
  const summary = [count && count + ' sắp tới', fired.length && fired.length + ' đã nhắc'].filter(Boolean).join(' · ');
  const start = () => setCreate(true);
  // Từ ô soạn tin của đúng hội thoại này: "@đặt lịch" mở popup tạo nhắc hẹn; "@veyra đặt lịch …" (đã xác nhận) tạo thẳng nhắc hẹn AI đã đọc.
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (
        event as CustomEvent<{ scope?: string; reminder?: { text: string; at: number; repeat?: string } }>
      ).detail;
      if (detail?.scope !== scope) return;
      const made = detail.reminder;
      if (!made) {
        setCreate(true);
        return;
      }
      if (
        save(
          [
            ...getReminders(),
            {
              text: made.text,
              at: made.at,
              ...(made.repeat ? { repeat: made.repeat } : {}),
              scope,
              account,
              name,
              id: crypto.randomUUID(),
            },
          ].sort(byTime),
        )
      )
        showChatNotice('Đã tạo nhắc hẹn: ' + made.text);
    };
    window.addEventListener('lumina:new-reminder', open);
    return () => window.removeEventListener('lumina:new-reminder', open);
  }, [scope, account, name]);
  const item = (reminder: Reminder) => {
    const date = new Date(reminder.at);
    return (
      <article
        key={reminder.id}
        className="mt-2.5 grid grid-cols-[54px_minmax(0,1fr)_32px] items-center gap-2.5 rounded-xl border border-(--line) py-2.5 pr-1.5 pl-2.5 text-sm [overflow-wrap:anywhere]"
      >
        <time
          className="overflow-hidden rounded-lg border border-(--line) text-center text-[21px] leading-[1.6] font-semibold"
          dateTime={date.toISOString()}
        >
          <span className="block bg-[#2061de] text-[11px] text-white">Tháng {date.getMonth() + 1}</span>
          {date.getDate()}
        </time>
        <div>
          <strong>{reminder.text}</strong>
          <small className="mt-1 block text-xs text-(--muted)">
            {reminder.done && 'Đã nhắc · '}
            {date.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
          </small>
          {reminder.repeat && (
            <small className="mt-1 block text-xs text-(--muted)">
              {reminder.repeat === 'DAILY' ? 'Hằng ngày' : 'Hằng tuần'}
            </small>
          )}
        </div>
        <button
          className={iconBtn}
          aria-label="Xóa nhắc hẹn"
          title="Xóa trên máy"
          onClick={() => save(getReminders().filter((item) => item.id !== reminder.id))}
        >
          <Icon name="trash" size={16} />
        </button>
      </article>
    );
  };
  function renderReminderList() {
    return createPortal(
      <dialog
        ref={list}
        className={
          ui.dialog +
          ' max-h-[90dvh] w-[min(460px,calc(100vw-32px))]! overflow-auto bg-(--surface)! p-[22px]! text-(--ink)!'
        }
        aria-label="Nhắc hẹn"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="m-0! text-[19px]!">
            Nhắc hẹn
            {summary && (
              <small className="mt-1 block text-xs font-normal text-(--muted) opacity-75"> · {summary}</small>
            )}
          </h2>
          <button className={iconBtn} aria-label="Đóng" onClick={() => list.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        {!total && <p>Chưa có nhắc hẹn.</p>}
        {upcoming.map(item)}
        {fired.length > 0 && <h3 className={listHead}>Đã nhắc</h3>}
        {fired.map(item)}
        <button
          className="mt-4 flex h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-(--blue-soft) font-[inherit] text-(--blue)"
          onClick={start}
        >
          <Icon name="plus" size={16} />
          Tạo nhắc hẹn
        </button>
      </dialog>,
      document.body,
    );
  }
  return (
    <section className="pt-1 pb-2.5 group-data-[customer]/customer:pb-2 group-data-[customer]/customer:pt-0">
      {quick &&
        createPortal(
          <button
            type="button"
            className="order-2 grid size-8 min-h-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-[22px] font-normal text-[#1d2939] hover:bg-[#eff6ff] hover:text-[#0068ff] aria-expanded:bg-(--blue-soft) aria-expanded:text-(--blue) dark:text-(--muted)"
            aria-label="Tạo nhắc hẹn"
            title="Tạo nhắc hẹn"
            aria-haspopup="dialog"
            onClick={start}
          >
            <Icon name="calendar" size={19} />
          </button>,
          quick,
        )}
      <h3 className={listHead}>
        <button
          type="button"
          className="flex h-8 w-auto flex-1 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent p-0 text-[length:inherit] font-[inherit] text-inherit hover:bg-(--blue-soft) hover:text-(--blue)"
          aria-haspopup="dialog"
          onClick={() => (total ? list.current?.showModal() : start())}
        >
          <Icon name="calendar" size={18} />
          Nhắc hẹn ({count})
          {fired.length > 0 && (
            <small className="mt-1 block text-xs font-normal opacity-75"> · {fired.length} đã nhắc</small>
          )}
        </button>
        <button
          type="button"
          className={`${iconBtn} ml-auto text-(--blue)`}
          aria-label="Thêm nhắc hẹn"
          title="Thêm nhắc hẹn"
          onClick={start}
        >
          <Icon name="plus" size={19} />
        </button>
      </h3>
      {create &&
        createPortal(
          <ReminderForm
            close={() => setCreate(false)}
            add={(entry) =>
              save([...getReminders(), { ...entry, scope, account, name, id: crypto.randomUUID() }].sort(byTime))
            }
          />,
          document.body,
        )}
      {renderReminderList()}
    </section>
  );
}

export type Entry = Pick<Reminder, 'text' | 'at' | 'repeat'>;
export function openCalendar({ text, at, repeat }: Entry, account: string, guests: string) {
  const stamp = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
  const params = new URLSearchParams({ text, dates: stamp(at) + '/' + stamp(at + 1800000) });
  if (repeat) params.set('recur', 'RRULE:FREQ=' + repeat);
  if (account) params.set('authuser', account);
  if (guests) params.set('add', guests);
  const calendar = params.toString();
  if (isTauri()) {
    void invoke('open_personal_service', { service: 'google_calendar', calendar }).catch(() =>
      showChatNotice('Đã lưu trên máy nhưng không mở được Google Calendar.'),
    );
  } else
    window.open(
      `${appConfig.urls.googleCalendarRender}?action=TEMPLATE&${calendar}`,
      '_blank',
      'noopener,noreferrer',
    );
}

function preset(minutes: number) {
  const date = new Date(Date.now() + minutes * 60000);
  if (!minutes) {
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0);
  }
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ReminderForm({
  add,
  close,
  initial,
}: {
  add: (entry: Entry) => boolean;
  close: () => void;
  initial?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [when, setWhen] = useState(() => initial ?? preset(30));
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(600px,calc(100vw-24px))] max-w-none overflow-auto rounded-2xl border-0 bg-(--surface) p-0 text-(--ink) shadow-[0_20px_60px_#09162c33] backdrop:bg-[#0b162c66]"
      ref={dialog}
      onCancel={close}
      aria-labelledby="reminder-title"
    >
      <form
        className={`grid grid-cols-[minmax(0,1fr)] gap-[18px] p-[clamp(16px,3vw,28px)] text-base ${control}`}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const entry = {
            text: String(data.get('text')).trim(),
            at: new Date(when).getTime(),
            repeat: String(data.get('repeat')),
          };
          if (!entry.text || !Number.isFinite(entry.at) || entry.at <= Date.now())
            return setError('Nhập nội dung và chọn thời gian trong tương lai.');
          if (!add(entry)) return setError('Không lưu được nhắc hẹn.');
          if (google) {
            const account = String(data.get('account') ?? '').trim();
            const guests = String(data.get('guests') ?? '')
              .split(',')
              .map((email) => email.trim())
              .filter(Boolean)
              .join(',');
            openCalendar(entry, account, guests);
          }
          close();
        }}
      >
        <header className="flex items-center justify-between gap-2.5">
          <h2 className="m-0 text-[22px]" id="reminder-title">
            Tạo nhắc hẹn
          </h2>
          <button type="button" className={`${iconBtn} size-10`} aria-label="Đóng" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <label className={field}>
          Nội dung
          <textarea
            className="min-h-[124px] resize-y"
            autoFocus
            name="text"
            placeholder="Nhập nội dung hoặc liên kết"
            required
            maxLength={200}
            rows={4}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {[15, 30, 0].map((count) => (
            <button
              key={count}
              type="button"
              className="min-h-[42px] flex-auto cursor-pointer rounded-lg border-none bg-[var(--raised,#f1f4f8)] p-[9px] text-[15px] text-(--ink) hover:bg-(--blue-soft) hover:text-(--blue) aria-pressed:bg-(--blue-soft) aria-pressed:text-(--blue)"
              aria-pressed={when === preset(count)}
              onClick={() => setWhen(preset(count))}
            >
              {count ? count + ' phút nữa' : '9:00 ngày mai'}
            </button>
          ))}
        </div>
        <label className={field}>
          Thời gian nhắc
          <input type="datetime-local" required value={when} onChange={(event) => setWhen(event.target.value)} />
        </label>
        <label className={field}>
          Lặp lại
          <Select name="repeat">
            <option value="">Không lặp lại</option>
            <option value="DAILY">Hằng ngày</option>
            <option value="WEEKLY">Hằng tuần</option>
          </Select>
        </label>
        <div className="grid gap-3 border-t border-(--line) pt-4">
          <strong>Nhắc riêng trong ứng dụng</strong>
          <label className="flex cursor-pointer items-center justify-between font-medium">
            Thêm vào Google Calendar
            <input
              className="m-0 h-6 w-10 flex-none cursor-pointer appearance-none rounded-2xl border-0 bg-[#8592a7] p-[3px] after:block after:size-[18px] after:rounded-full after:bg-white after:content-[''] checked:bg-[#2061de] checked:after:translate-x-4"
              type="checkbox"
              role="switch"
              checked={google}
              onChange={(event) => setGoogle(event.target.checked)}
            />
          </label>
        </div>
        {google && (
          <>
            <label className={field}>
              Email tài khoản Google (tùy chọn)
              <input type="email" name="account" maxLength={254} placeholder="Dùng tài khoản mặc định" />
            </label>
            <label className={field}>
              Email khách mời (tùy chọn)
              <input
                type="email"
                multiple
                name="guests"
                maxLength={500}
                placeholder="Nhập các email cách nhau bằng dấu phẩy"
              />
            </label>
            <small className="-mt-[9px] text-sm leading-normal text-(--muted)">
              Kiểm tra tài khoản và khách mời rồi bấm Lưu trên Google Calendar. Lịch và nhắc hẹn trong ứng dụng độc lập
              với nhau.
            </small>
          </>
        )}
        {error && (
          <span className="text-[#d44a42]" role="alert">
            {error}
          </span>
        )}
        <footer className="flex items-center justify-end gap-2.5 border-t border-(--line) pt-4">
          <button type="button" className={`${footBtn} ${ui.buttonSecondary}`} onClick={close}>
            Hủy
          </button>
          <button className={`${ui.btnPrimaryTone} ${footBtn}`}>Tạo nhắc hẹn</button>
        </footer>
      </form>
    </dialog>
  );
}
