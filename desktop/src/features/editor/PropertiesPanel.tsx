import { Select } from '@/components/Select';
import { itemDurationMs, type TimelineItem } from '@/features/editor/timelineModel.ts';

function fmt(ms: number) {
  const total = Math.max(0, ms) / 1000;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${(total % 60).toFixed(1).padStart(4, '0')}`;
}

const row =
  'grid grid-cols-[minmax(0,1fr)] items-center gap-[5px] text-[13px] text-[#4a5160] [&>span:first-child]:text-xs [&>span:first-child]:text-[#6b7383]';
const field =
  'h-8 w-full min-w-0 rounded-[7px] border border-(--line) bg-white px-2 text-[13px] text-(--ink) disabled:bg-[#fafbfc] dark:bg-(--raised) dark:disabled:bg-(--raised)';
const pairInput = field + ' w-auto flex-[1_1_0]';
const pair = 'grid grid-cols-[repeat(2,minmax(0,1fr))] gap-1.5';
const pairLabel = 'flex min-w-0 items-center gap-1.5 text-xs text-[#6b7383]';
const scrollThin =
  '[scrollbar-width:thin] [scrollbar-color:#cfd5e1_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-lg [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-[#cfd5e1] [&::-webkit-scrollbar-thumb]:bg-clip-content';

/** Read-only summary of the selected item; editing arrives with the properties phase. */
export function PropertiesPanel({ item, title }: { item?: TimelineItem; title?: string }) {
  const video = item?.kind === 'video' ? item : undefined;
  const name = item ? (title ?? (item.kind === 'text' || item.kind === 'subtitle' ? item.text : item.kind)) : '';
  const shell =
    'flex min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-(--line) bg-white dark:bg-(--surface) ' +
    scrollThin;
  const header = (
    <header className="flex min-h-[46px] items-center justify-between gap-[5px] px-3.5 text-[17px] font-bold text-(--ink)">
      <strong>Thuộc tính</strong>
    </header>
  );
  // Nothing selected: say so, instead of a form full of values that cannot be changed.
  if (!item)
    return (
      <aside className={shell} aria-label="Thuộc tính clip">
        {header}
        <div className="m-auto grid max-w-[220px] justify-items-center gap-2 px-4 pb-8 text-center">
          <span
            className="grid size-12 place-items-center rounded-full bg-(--blue-soft) text-xl text-(--blue)"
            aria-hidden="true"
          >
            ▣
          </span>
          <strong className="text-[15px] text-(--ink)">Chưa chọn clip</strong>
          <p className="m-0 text-[13px] leading-normal text-(--muted)">
            Bấm vào một clip trên timeline để xem thời lượng, vị trí và các thuộc tính của nó.
          </p>
        </div>
      </aside>
    );
  return (
    <aside className={shell} aria-label="Thuộc tính clip">
      {header}
      <div className="grid gap-2.5 px-3.5 pt-1 pb-2" aria-disabled="true">
        <label className={row}>
          <span>Tên clip</span>
          <input className={field} disabled placeholder="—" value={name} readOnly />
        </label>
        <div className={row}>
          <span>Vị trí</span>
          <div className={pair}>
            <label className={pairLabel}>
              X<input className={pairInput} disabled value="0 px" readOnly />
            </label>
            <label className={pairLabel}>
              Y<input className={pairInput} disabled value="0 px" readOnly />
            </label>
          </div>
        </div>
        <div className={row}>
          <span>Kích thước</span>
          <div className={pair}>
            <label className={pairLabel}>
              W<input className={pairInput} disabled value="100 %" readOnly />
            </label>
            <label className={pairLabel}>
              H<input className={pairInput} disabled value="100 %" readOnly />
            </label>
          </div>
        </div>
        <label className={row}>
          <span>Xoay</span>
          <input className={field} disabled value="0 °" readOnly />
        </label>
        <label className={row}>
          <span>Độ mờ</span>
          <span className="flex min-w-0 items-center gap-2">
            <input
              className="h-1 min-w-[60px] flex-[1_1_60px] accent-(--blue)"
              type="range"
              disabled
              value={100}
              readOnly
            />
            <input className={field + ' w-16 flex-[0_0_64px]'} disabled value="100 %" readOnly />
          </span>
        </label>
        <label className={row}>
          <span>Tốc độ</span>
          <Select disabled value="x">
            <option value="x">{(video?.speed ?? 1).toFixed(2).replace('.', ',')}×</option>
          </Select>
        </label>
        <div className={row}>
          <span>Cắt</span>
          <div className={pair}>
            <input className={field} disabled value={video ? fmt(video.inMs) : '00:00.0'} readOnly />
            <input className={field} disabled value={video ? fmt(video.outMs) : '00:00.0'} readOnly />
          </div>
        </div>
        {item ? (
          <div className={row}>
            <span>Thời lượng</span>
            <input className={field} disabled value={fmt(itemDurationMs(item))} readOnly />
          </div>
        ) : null}
      </div>
      <p className="mx-3.5 mt-auto mb-3.5 text-xs text-[#8a91a0]">Chỉ xem: chỉnh thuộc tính sẽ có ở giai đoạn sau.</p>
    </aside>
  );
}
