// Khối mã có tên tệp trong câu trả lời thành thẻ để lưu về máy.
import { Icon } from '@/components/Icon';
import { answerFiles } from '@/features/chat/answer-files';
import { OFFICE } from '@/features/chat/office';

function save(name: string, body: string) {
  const link = document.createElement('a');
  const office = OFFICE[name.split('.').pop()!.toLowerCase()];
  // BOM để Excel đọc đúng tiếng Việt trong CSV.
  const blob = office
    ? new Blob([office(body) as BlobPart], { type: 'application/octet-stream' })
    : new Blob([name.endsWith('.csv') ? '\ufeff' : '', body], { type: 'text/plain' });
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function AnswerFiles({ text }: { text: string }) {
  const files = answerFiles(text);
  if (!files.length) return null;
  return (
    <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 whitespace-normal">
      {files.map(({ name, body }, index) => (
        <li
          key={index}
          className="flex max-w-[420px] items-center gap-3 rounded-xl border border-(--line) bg-(--surface) p-3"
        >
          <span className="grid size-10 flex-none place-items-center rounded-lg bg-(--blue-soft) text-(--blue)">
            <Icon name="file" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-sm" title={name}>
              {name}
            </strong>
            <small className="text-(--muted)">{Math.max(1, Math.round(new Blob([body]).size / 1024))} KB</small>
          </span>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-(--line) bg-transparent px-3 py-1.5 text-sm text-(--ink) hover:bg-(--soft)"
            onClick={() => save(name, body)}
          >
            <Icon name="download" size={15} />
            Lưu
          </button>
        </li>
      ))}
    </ul>
  );
}
