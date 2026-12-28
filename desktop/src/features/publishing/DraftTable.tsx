import { Icon } from '@/components/Icon';
import { destinationSummary, formatCount, characterLimit, type Draft } from '@/features/publishing/draft';

const headerCell = 'px-4 py-3 text-left text-xs! font-semibold tracking-wide whitespace-nowrap text-(--muted) uppercase';
const bodyCell = 'px-4 py-2 align-middle text-sm!';
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)';

function StatusChip({ status }: { status: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-(--line)/50 px-2.5 py-1 text-xs! font-medium whitespace-nowrap text-(--muted)" title={status}>
      <span className="size-1.5 shrink-0 rounded-full bg-(--muted)" aria-hidden="true" />
      <span className="truncate">{status}</span>
    </span>
  );
}

export function DraftTable({
  drafts,
  onOpen,
  onDelete,
}: {
  drafts: Draft[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-(--line) bg-(--surface) dark:bg-(--raised)">
      <table className="w-full! table-fixed border-collapse text-left">
        <caption className="sr-only">Danh sách bài đăng đang soạn</caption>
        <thead className="border-b border-(--line) bg-(--raised) dark:bg-(--surface)/60">
          <tr>
            <th scope="col" className={`${headerCell} w-24`}>
              Bài
            </th>
            <th scope="col" className={`${headerCell} w-14 min-[480px]:w-56`}>
              Nơi đăng
            </th>
            <th scope="col" className={`${headerCell} hidden sm:table-cell`}>
              Nội dung
            </th>
            <th scope="col" className={`${headerCell} w-28 text-right!`}>
              Ký tự
            </th>
            <th scope="col" className={`${headerCell} hidden w-40 sm:table-cell`}>
              Trạng thái
            </th>
            <th scope="col" className={`${headerCell} w-14 text-right! sm:w-24`}>
              <span className="sr-only">Thao tác</span>
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr+tr]:border-t [&>tr+tr]:border-(--line)">
          {drafts.map((draft, index) => {
            const places = destinationSummary(draft);
            const over = draft.text.length > characterLimit(draft);
            const preview = draft.text.trim().replace(/\s+/g, ' ');
            return (
              <tr
                key={draft.id}
                className="h-14 cursor-pointer transition-colors hover:bg-(--raised) dark:hover:bg-(--surface)"
                onClick={() => onOpen(draft.id)}
              >
                <td className={bodyCell}>
                  <button
                    type="button"
                    className={`min-h-11 cursor-pointer rounded-lg border-0 bg-transparent px-1 text-sm! font-bold whitespace-nowrap text-(--ink) ${focusRing}`}
                    aria-label={`Mở Bài ${index + 1}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(draft.id);
                    }}
                  >
                    Bài {index + 1}
                  </button>
                  <span className="block max-w-32 truncate text-xs text-(--muted) sm:hidden">{preview || 'Chưa có nội dung'}</span>
                </td>
                <td className={bodyCell}>
                  <span className="hidden truncate min-[480px]:block" title={places}>{places}</span>
                  <span className="sr-only min-[480px]:hidden">{places}</span>
                </td>
                <td className={`${bodyCell} hidden max-w-0 sm:table-cell`}>
                  <span className={`block truncate ${preview ? 'text-(--ink)' : 'text-(--muted) italic opacity-70'}`}>
                    {preview || '(trống)'}
                  </span>
                </td>
                <td
                  className={`${bodyCell} text-right whitespace-nowrap tabular-nums ${over ? 'font-semibold text-(--danger)' : 'text-(--muted)'}`}
                >
                  {formatCount(draft.text.length)}
                </td>
                <td className={`${bodyCell} hidden sm:table-cell`}>
                  <StatusChip status={draft.status} />
                </td>
                <td className={`${bodyCell} text-right`}>
                  <button
                    type="button"
                    className={`inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--line)/60 bg-transparent px-2 text-sm! font-medium text-(--muted) transition-colors hover:border-(--danger) hover:bg-(--danger)/10 hover:text-(--danger) focus-visible:border-(--danger) focus-visible:text-(--danger) ${focusRing}`}
                    aria-label={`Xóa Bài ${index + 1}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(draft.id);
                    }}
                  >
                    <Icon name="trash" size={16} />
                    <span className="hidden lg:inline">Xóa</span>
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
