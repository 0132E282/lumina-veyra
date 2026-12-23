import { useState } from 'react';
import { ClickableImage } from '@/features/inbox/ClickableImage';

export function ChatSticker({ src, loading }: { src?: string; loading?: boolean }) {
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) return <p>{loading ? 'Đang tải nhãn dán…' : 'Nhãn dán · không có ảnh'}</p>;
  return <ClickableImage className="chat-sticker" src={src} alt="Nhãn dán" onError={() => setFailed(src)} />;
}
