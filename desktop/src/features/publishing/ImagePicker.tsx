import { appConfig } from '../../shared/config.ts';
import { ui } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { useEffect, useState } from 'react';

function ImagePreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState('');

  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  return (
    <li className="flex w-36 flex-col gap-2 rounded-lg border border-(--line) p-2">
      {url && <img className="h-28 w-full rounded-md object-cover" src={url} alt={`Xem trước ${file.name}`} />}
      <span className="truncate text-xs text-(--ink)" title={file.name}>
        {file.name}
      </span>
      <button className={ui.btnSecondary} type="button" onClick={onRemove} aria-label={`Xóa ảnh ${file.name}`}>
        Xóa ảnh
      </button>
    </li>
  );
}

export function ImagePicker({ images, onChange }: { images: File[]; onChange: (images: File[]) => void }) {
  const [error, setError] = useState('');
  const addFiles = (files: File[]) => {
    const selected = files.filter((file) => file.type.startsWith('image/'));
    setError(selected.length !== files.length ? 'Chỉ có thể chọn tệp hình ảnh.' : '');
    if (selected.length) onChange([...images, ...selected]);
  };
  return (
    <section className="flex flex-col gap-2" aria-label="Hình ảnh bài đăng">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={ui.label}>Hình ảnh {images.length > 0 && `(${images.length})`}</span>
      </div>
      <label className="relative inline-flex aspect-square w-28 max-w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-(--line) bg-(--surface) text-sm font-medium text-(--ink) transition-colors hover:border-(--blue) hover:text-(--blue) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--blue)" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles(Array.from(event.dataTransfer.files)); }}>
        <Icon name="upload" size={22} />
        <span>Chọn hình ảnh</span>
        <input
          type="file"
          aria-label="Hình ảnh"
          accept="image/*"
          multiple
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          onChange={(event) => {
            addFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
        />
      </label>
      <p className={ui.hint}>
        Kéo ảnh vào ô hoặc chọn tệp. Page: tối đa {appConfig.publishing.pageMaxPhotos} ảnh, mỗi ảnh {appConfig.publishing.pagePhotoMiB} MB. Ảnh được lưu cùng bản nháp.
      </p>
      {error && (
        <p className="text-sm text-(--danger)" role="alert">
          {error}
        </p>
      )}
      {images.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0" aria-label="Ảnh đã chọn">
          {images.map((file, index) => (
            <ImagePreview
              key={`${file.name}-${file.lastModified}-${index}`}
              file={file}
              onRemove={() => onChange(images.filter((_, i) => i !== index))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
