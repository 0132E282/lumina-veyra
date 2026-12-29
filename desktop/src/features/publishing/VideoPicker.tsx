import { appConfig } from '../../shared/config.ts';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useEffect, useState } from 'react';

function VideoPreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    <li className="flex w-48 max-w-full flex-col gap-2 rounded-lg border border-(--line) p-2">
      {url && <video className="aspect-video w-full rounded-md bg-black" src={url} controls preload="metadata" aria-label={`Xem trước video ${file.name}`} />}
      <span className="truncate text-xs text-(--ink)" title={file.name}>{file.name}</span>
      <button className={ui.btnSecondary} type="button" onClick={onRemove} aria-label={`Xóa video ${file.name}`}>Xóa video</button>
    </li>
  );
}

export function VideoPicker({ videos, onChange }: { videos: File[]; onChange: (videos: File[]) => void }) {
  const [error, setError] = useState('');
  const addFiles = (files: File[]) => {
    const selected = files.filter((file) => file.type.startsWith('video/'));
    setError(selected.length !== files.length ? 'Chỉ có thể chọn tệp video.' : '');
    if (selected.length) onChange([...videos, ...selected]);
  };
  return (
    <section className="flex flex-col gap-2" aria-label="Video bài đăng">
      <span className={ui.label}>Video {videos.length > 0 && `(${videos.length})`}</span>
      <label className="relative inline-flex aspect-square w-28 max-w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-(--line) bg-(--surface) text-sm font-medium text-(--ink) hover:border-(--blue) hover:text-(--blue) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--blue)" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles(Array.from(event.dataTransfer.files)); }}>
        <Icon name="upload" size={22} />
        <span>Chọn video</span>
        <input type="file" aria-label="Video" accept="video/*" multiple className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(event) => {
          addFiles(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = '';
        }} />
      </label>
      <p className={ui.hint}>Kéo video vào ô hoặc chọn tệp. Page: một video dưới {appConfig.publishing.pageVideoMiB} MB, không kèm ảnh. Video được lưu cùng bản nháp.</p>
      {error && <p className="text-sm text-(--danger)" role="alert">{error}</p>}
      {videos.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-3 p-0" aria-label="Video đã chọn">
        {videos.map((file, index) => <VideoPreview key={`${file.name}-${file.lastModified}-${index}`} file={file} onRemove={() => onChange(videos.filter((_, i) => i !== index))} />)}
      </ul>}
    </section>
  );
}
