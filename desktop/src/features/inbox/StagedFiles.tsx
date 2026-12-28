import { Icon } from '@/components/Icon';
import { useEffect, useMemo, useState } from 'react';

const MAX_STAGED = 10;

/**
 * Tệp dán (ảnh chụp màn hình, tệp đã sao chép) được giữ ở ô soạn tin, chưa gửi. Bấm Gửi mới gửi cùng tin nhắn;
 * `send` là hàm gửi tệp của kênh. Chỉ lưu trong bộ nhớ của ô soạn, không ghi ra đĩa.
 */
export function useStagedFiles(send: ((files: File[]) => void) | undefined, resetKey: string) {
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

function Thumb({ file }: { file: File }) {
  const url = useMemo(() => (file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url ? (
    <img className="size-full object-cover" src={url} alt="" />
  ) : (
    <span className="grid size-full place-items-center text-[#667085]">
      <Icon name="file" size={20} />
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
        <li
          key={`${file.name}:${file.size}:${index}`}
          className="relative flex w-[132px] items-center gap-2 rounded-lg border border-(--line) bg-(--raised) p-1"
        >
          <span className="size-9 flex-none overflow-hidden rounded-md bg-white">
            <Thumb file={file} />
          </span>
          <span className="min-w-0 truncate text-xs text-(--ink)" title={file.name}>
            {file.name || 'Tệp'}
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
