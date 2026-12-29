// Các tin đang chờ AI trả lời xong: bấm để sửa, × để bỏ.

const reset = 'cursor-pointer text-inherit [font:inherit]! disabled:cursor-default';

export type Queued = { key: string; text: string; sourceId: string; tag: string };

type Props = { queue: Queued[]; onEdit: (item: Queued) => void; onRemove: (key: string) => void };

export function QueuedMessages({ queue, onEdit, onRemove }: Props) {
  if (!queue.length) return null;
  return (
    <ul className="mx-auto mt-2.5 mb-0 flex w-(--composer) flex-none list-none flex-col gap-1.5 p-0">
      {queue.map((item) => (
        <li
          key={item.key}
          className="flex items-center gap-2 rounded-xl border border-(--line) bg-(--soft) py-1.5 pr-1.5 pl-3 text-sm"
        >
          <button
            type="button"
            className={reset + ' min-w-0 flex-1 cursor-text truncate text-left'}
            title="Bấm để sửa"
            onClick={() => onEdit(item)}
          >
            <span className="text-(--muted)">Chờ gửi: </span>
            {item.text}
          </button>
          <button
            type="button"
            className={reset + ' size-7 flex-none rounded-lg text-(--muted) hover:bg-(--surface)'}
            aria-label={'Bỏ tin chờ: ' + item.text}
            onClick={() => onRemove(item.key)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
