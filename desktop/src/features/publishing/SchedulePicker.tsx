import { appConfig } from '../../shared/config.ts';
import { Icon } from '@/components/Icon';
import { padTwoDigits, toLocalInputValue } from '@/features/publishing/draft';
import { useState, type ReactNode } from 'react';

const monthOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Giờ gợi ý khi mở hộp: một tiếng nữa, làm tròn lên bội số 5 phút. */
export function defaultSchedule(): string {
  const date = new Date(Date.now() + 3_600_000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return toLocalInputValue(date);
}

function presets() {
  const now = new Date();
  const at = (days: number, hour: number) => {
    const date = addDays(now, days);
    date.setHours(hour);
    return date;
  };
  return [
    { label: 'Sau 1 giờ', value: defaultSchedule() },
    {
      label: 'Tối nay 20:00',
      value: toLocalInputValue(at(0, 20)),
      past: at(0, 20).getTime() <= now.getTime() + appConfig.publishing.pageLeadMinutes * 60_000,
    },
    { label: 'Sáng mai 09:00', value: toLocalInputValue(at(1, 9)) },
  ].filter((item) => !item.past);
}

const timeSelect =
  'h-10 cursor-pointer rounded-lg border border-(--line) bg-(--surface) px-1.5 text-[13px] text-(--ink) tabular-nums';

export function SchedulePicker({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  children?: ReactNode;
}) {
  const picked = new Date(value);
  const valid = Number.isFinite(picked.getTime());
  const current = valid ? picked : new Date(defaultSchedule());
  const [month, setMonth] = useState(() => monthOf(current));
  const today = startOfDay(new Date());
  const last = addDays(today, appConfig.publishing.maxScheduleDays);
  // Chỉ vẽ ngày của tháng đang xem; ô trống đứng trước để ngày 1 rơi đúng thứ (tuần bắt đầu thứ Hai).
  const blanks = (month.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const days = Array.from({ length }, (_, index) => addDays(month, index));
  const pickDateTime = (changes: { date?: Date; hour?: number; minute?: number }) => {
    const date = changes.date ?? current;
    onChange(
      toLocalInputValue(
        new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          changes.hour ?? current.getHours(),
          changes.minute ?? current.getMinutes(),
        ),
      ),
    );
  };
  const shiftMonth = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const arrow =
    'grid size-7 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--ink) hover:bg-(--blue-soft) disabled:cursor-not-allowed disabled:opacity-30';
  const minutes = Array.from({ length: 12 }, (_, index) => index * 5);
  if (!minutes.includes(current.getMinutes())) minutes.push(current.getMinutes());

  function renderDateOptions() {
    return (
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between">
          <button
            type="button"
            className={arrow}
            aria-label="Tháng trước"
            disabled={month <= today}
            onClick={() => shiftMonth(-1)}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <strong className="text-[13px]">
            Tháng {month.getMonth() + 1}, {month.getFullYear()}
          </strong>
          <button
            type="button"
            className={arrow}
            aria-label="Tháng sau"
            disabled={new Date(month.getFullYear(), month.getMonth() + 1, 1) > last}
            onClick={() => shiftMonth(1)}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <div className="grid grid-cols-7 justify-items-center gap-y-1.5">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((name) => (
            <span key={name} className="py-1 text-[11px] font-semibold text-(--muted)">
              {name}
            </span>
          ))}
          {Array.from({ length: blanks }, (_, index) => (
            <span key={`blank-${index}`} aria-hidden="true" />
          ))}
          {days.map((day) => {
            const chosen = valid && startOfDay(picked).getTime() === day.getTime();
            return (
              <button
                key={day.getTime()}
                type="button"
                disabled={day < today || day > last}
                aria-pressed={chosen}
                aria-label={day.toLocaleDateString('vi-VN')}
                onClick={() => pickDateTime({ date: day })}
                className={`size-11 cursor-pointer rounded-full border p-0 text-[13px] tabular-nums disabled:cursor-default disabled:opacity-30 ${chosen ? 'border-(--blue) bg-(--blue) font-bold text-white' : `bg-transparent text-(--ink) hover:bg-(--blue-soft) ${day.getTime() === today.getTime() ? 'border-(--blue)' : 'border-transparent'}`}`}
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  function renderTimeOptions() {
    return (
      <div className="flex min-w-0 flex-col gap-4 border-(--line) sm:border-l sm:pl-6">
        <div className="grid gap-1 rounded-xl bg-(--line)/30 p-1">
          {presets().map((item) => (
            <button
              key={item.label}
              type="button"
              aria-pressed={value === item.value}
              className={`cursor-pointer rounded-md border-0 px-1 py-2.5 text-xs font-semibold whitespace-nowrap ${value === item.value ? 'bg-(--surface) text-(--blue) shadow-sm' : 'bg-transparent text-(--muted) hover:text-(--ink)'}`}
              onClick={() => {
                onChange(item.value);
                setMonth(monthOf(new Date(item.value)));
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-[13px]">
          <Icon name="calendar" size={15} />
          <span className="mr-auto font-semibold">
            {valid
              ? picked.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' })
              : 'Chưa chọn ngày'}
          </span>
          <select
            className={timeSelect}
            aria-label="Giờ"
            value={current.getHours()}
            onChange={(event) => pickDateTime({ hour: Number(event.target.value) })}
          >
            {Array.from({ length: 24 }, (_, hour) => (
              <option key={hour} value={hour}>
                {padTwoDigits(hour)}
              </option>
            ))}
          </select>
          <span aria-hidden="true">:</span>
          <select
            className={timeSelect}
            aria-label="Phút"
            value={current.getMinutes()}
            onChange={(event) => pickDateTime({ minute: Number(event.target.value) })}
          >
            {minutes
              .sort((a, b) => a - b)
              .map((minute) => (
                <option key={minute} value={minute}>
                  {padTwoDigits(minute)}
                </option>
              ))}
          </select>
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_17rem]">
      {renderDateOptions()}
      {renderTimeOptions()}
    </div>
  );
}
