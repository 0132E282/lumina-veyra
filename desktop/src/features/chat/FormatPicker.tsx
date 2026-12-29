import { DURATIONS, RATIOS, VIDEO_TYPE_LABELS } from '@/features/chat/flow';
import type { AspectRatio, VideoType } from '@/project';

/** Lớp dùng chung cho các nút "chip", nút hành động/nút phụ trong bong bóng chat và vòng xoay chờ. */
export const chipRow = 'flex flex-wrap gap-1.5';
export const chip = (active: boolean) =>
  'cursor-pointer rounded-full border px-3 py-[5px] text-[13px] ' +
  (active
    ? 'border-(--blue) bg-(--blue-soft) font-semibold text-(--blue)'
    : 'border-(--line) bg-(--surface) text-(--ink)');
export const bubbleAction =
  'cursor-pointer rounded-lg border-0 bg-(--blue) px-3.5 py-[7px] text-[13px] font-semibold text-white';
export const bubbleGhost =
  'cursor-pointer rounded-lg border border-(--line) bg-(--surface) px-3.5 py-[7px] text-[13px] text-(--ink) hover:border-(--blue-line) hover:text-(--blue)';
export const confirmBox =
  'grid gap-2 rounded-lg border border-(--blue-line) bg-(--blue-soft) px-2.5 py-2 text-xs leading-[1.45] text-(--ink)';
export const spinner =
  'size-3.5 rounded-full border-2 border-[#d6def0] border-t-(--blue) animate-spin [animation-duration:.8s] motion-reduce:animate-none';

export interface FormatValue {
  ratio: AspectRatio;
  type: VideoType;
  duration: number;
  audience: string;
  style: string;
}

const group = 'grid gap-1.5';
const groupLabel = 'text-xs font-semibold text-(--muted)';
const field =
  'box-border h-[34px] min-w-0 rounded-lg border border-(--line) bg-(--surface) px-2.5 text-[13px] text-(--ink) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--blue) dark:bg-(--raised)';
const chipSm = (active: boolean) =>
  'min-h-8 min-w-0 cursor-pointer truncate rounded-lg border px-1.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--blue) ' +
  (active
    ? 'border-(--blue) bg-(--blue-soft) font-semibold text-(--blue)'
    : 'border-(--line) bg-(--surface) text-(--ink) hover:bg-(--raised)');

/** Bộ chọn khung hình / loại / thời lượng / người xem / phong cách của project video. `compact` dùng cho panel hẹp. */
export function FormatPicker({
  value,
  onChange,
  onConfirm,
  confirmLabel = 'Lưu thiết lập',
  compact = false,
  confirmDisabled = false,
}: {
  value: FormatValue;
  onChange: (value: FormatValue) => void;
  onConfirm: () => void;
  confirmLabel?: string;
  compact?: boolean;
  confirmDisabled?: boolean;
}) {
  const layout = compact
    ? { chip: chipSm, options: 'grid gap-1.5 grid-cols-3', times: 'grid gap-1.5 grid-cols-5' }
    : { chip, options: chipRow, times: chipRow };
  const c = layout.chip;
  const types = Object.keys(VIDEO_TYPE_LABELS) as VideoType[];
  const ratios = (
    <div className={layout.options}>
      {RATIOS.map((ratio) => (
        <button
          key={ratio}
          type="button"
          className={c(value.ratio === ratio)}
          aria-pressed={value.ratio === ratio}
          onClick={() => onChange({ ...value, ratio })}
        >
          {ratio}
        </button>
      ))}
    </div>
  );
  const kinds = (
    <div className={layout.options}>
      {types.map((type) => (
        <button
          key={type}
          type="button"
          className={c(value.type === type)}
          aria-pressed={value.type === type}
          title={VIDEO_TYPE_LABELS[type]}
          onClick={() => onChange({ ...value, type })}
        >
          {VIDEO_TYPE_LABELS[type]}
        </button>
      ))}
    </div>
  );
  const times = (
    <div className={layout.times}>
      {DURATIONS.map((duration) => (
        <button
          key={duration}
          type="button"
          className={c(value.duration === duration)}
          aria-pressed={value.duration === duration}
          onClick={() => onChange({ ...value, duration })}
        >
          {duration}s
        </button>
      ))}
    </div>
  );
  const audience = (
    <label className={group}>
      <span className={groupLabel}>Người xem (tùy chọn)</span>
      <input
        className={field}
        value={value.audience}
        maxLength={120}
        onChange={(event) => onChange({ ...value, audience: event.currentTarget.value })}
        placeholder="Ví dụ: người trẻ 18–30 tuổi"
      />
    </label>
  );
  const style = (
    <label className={group}>
      <span className={groupLabel}>Phong cách (tùy chọn)</span>
      <input
        className={field}
        value={value.style}
        maxLength={120}
        onChange={(event) => onChange({ ...value, style: event.currentTarget.value })}
        placeholder="Ví dụ: hoạt hình 3D ấm áp"
      />
    </label>
  );
  const save = (
    <button
      type="button"
      className={
        bubbleAction +
        ' min-h-8 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)' +
        (compact ? ' w-full' : ' mt-0.5 justify-self-start')
      }
      disabled={confirmDisabled}
      onClick={onConfirm}
    >
      {confirmLabel}
    </button>
  );
  if (!compact)
    return (
      <div className="mt-2.5 grid min-w-[260px] gap-3">
        <div className={group}>
          <span className={groupLabel}>Khung hình</span>
          {ratios}
        </div>
        <div className={group}>
          <span className={groupLabel}>Loại video</span>
          {kinds}
        </div>
        <div className={group}>
          <span className={groupLabel}>Thời lượng</span>
          {times}
        </div>
        {audience}
        {style}
        {save}
      </div>
    );
  return (
    <div className="@container grid min-w-0 gap-2">
      <div className={group}>
        <span className={groupLabel}>Khung hình</span>
        {ratios}
      </div>
      <div className={group}>
        <span className={groupLabel}>Loại video</span>
        {kinds}
      </div>
      <div className={group}>
        <span className={groupLabel}>Thời lượng</span>
        {times}
      </div>
      <div className="grid gap-2 @[300px]:grid-cols-2">
        {audience}
        {style}
      </div>
      <div className="sticky bottom-0 -mx-1 bg-(--surface) px-1 pt-1">{save}</div>
    </div>
  );
}
