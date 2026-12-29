import { Icon } from '@/components/Icon';
import { useEffect, useMemo, useState } from 'react';

const MAX_STAGED = 10;

/**
 * Tệp dán (ảnh chụp màn hình, tệp đã sao chép) được giữ ở ô soạn tin, chưa gửi. Bấm Gửi mới gửi cùng tin nhắn;
 * `send` là hàm gửi tệp của kênh. Chỉ lưu trong bộ nhớ của ô soạn, không ghi ra đĩa.
 */
export function useStagedFiles(send: ((files: File[]) => void) | null = null, resetKey: string) {
  const [staged, setStaged] = useState<File[]>([]);
  useEffect(() => {
    setStaged([]);
  }, [resetKey]);
  return {
    staged,
    add: (files: File[]) => setStaged((current) => [...current, ...files].slice(0, MAX_STAGED)),
    remove: (index: number) => setStaged((current) => current.filter((_, at) => at !== index)),
    /** Gửi các tệp đang giữ; trả về true nếu có tệp được gửi. */
    flush: (): boolean => {
      if (!staged.length || !send) return false;
      const files = staged;
      setStaged([]);
      send(files);
      return true;
    },
  };
}

const KIND_COLOR: [RegExp, string][] = [
  [/^PDF$/, '#d92d20'],
  [/^(XLSX?|CSV)$/, '#039855'],
  [/^(DOCX?|RTF)$/, '#1570ef'],
  [/^PPTX?$/, '#e04f16'],
  [/^(ZIP|RAR|7Z)$/, '#b54708'],
];

function Thumb({ file }: { file: File }) {
  const url = useMemo(() => (file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  if (url) return <img className="size-full object-cover" src={url} alt="" />;
  const extension = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1]?.toUpperCase() ?? 'TỆP';
  const color = KIND_COLOR.find(([pattern]) => pattern.test(extension))?.[1] ?? '#667085';
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 px-1.5" style={{ color }}>
      <Icon name="file" size={30} />
      <span className="text-[11px] leading-3 font-bold">{extension}</span>
      <span className="w-full truncate text-center text-[10px] leading-3 text-[#475467]">{file.name}</span>
    </span>
  );
}

export function StagedFilesBar({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (!files.length) return null;
  return (
    <ul
      className="m-0 flex list-none flex-wrap gap-2 border-b border-b-[#eef0f4] px-4 pt-3 pb-2.5 dark:border-b-(--line)"
      aria-label="Tệp đính kèm chờ gửi"
    >
      {files.map((file, index) => (
        // Mọi tệp đều là ô vuông: ảnh hiện hình, tệp khác hiện biểu tượng theo loại và tên.
        <li
          key={`${file.name}:${file.size}:${index}`}
          className="relative rounded-lg border border-(--line) bg-(--raised) p-1"
          title={file.name}
        >
          <span className="block size-24 overflow-hidden rounded-md bg-white">
            <Thumb file={file} />
          </span>
          <button
            type="button"
            className="absolute -top-1.5 -right-1.5 grid size-[18px] cursor-pointer place-items-center rounded-full border border-(--line) bg-white p-0 text-[#475467]"
            aria-label={`Bỏ ${file.name || 'tệp'}`}
            onClick={() => onRemove(index)}
          >
            <Icon name="close" size={10} />
          </button>
        </li>
      ))}
    </ul>
  );
}
