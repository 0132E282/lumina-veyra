import { ClickableImage } from '@/features/inbox/ClickableImage';
import { useState } from 'react';

export function ChatSticker({ src, loading }: { src?: string; loading?: boolean }) {
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) return <p>{loading ? 'Đang tải nhãn dán…' : 'Nhãn dán · không có ảnh'}</p>;
  return (
    <ClickableImage
      className="block size-32 max-w-full rounded-none border-0 bg-transparent object-contain shadow-none"
      src={src}
      alt="Nhãn dán"
      onError={() => setFailed(src)}
    />
  );
}
