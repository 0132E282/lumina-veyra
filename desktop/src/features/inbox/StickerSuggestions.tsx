// Hàng sticker gợi ý theo emoji hoặc từ đang gõ, nằm ngay trên ô nhập.
import { useEffect, useState } from 'react';
import { stickerKeyword, type Sticker, type StickerApi } from '@/features/inbox/stickers';

export function StickerSuggestions({ api, draft, onSent }: { api: StickerApi; draft: string; onSent: () => void }) {
  const keyword = stickerKeyword(draft);
  const [found, setFound] = useState<{ keyword: string; stickers: Sticker[] }>();
  useEffect(() => {
    if (!keyword) return;
    let stale = false;
    // Đợi ngừng gõ rồi mới hỏi Zalo.
    const timer = window.setTimeout(() => {
      void api
        .suggest(keyword)
        .then((stickers) => !stale && setFound({ keyword, stickers }))
        .catch(() => {});
    }, 500);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [keyword]);
  if (!keyword || found?.keyword !== keyword || !found.stickers.length) return null;
  return (
    <div className="flex gap-1 overflow-x-auto border-t border-(--line) bg-(--surface) px-2 py-1.5">
      {found.stickers.map((sticker) => (
        <button
          type="button"
          key={sticker.id}
          className="size-20 flex-none cursor-pointer rounded-lg border-0 bg-transparent p-1 hover:bg-(--blue-soft)"
          aria-label="Gửi sticker gợi ý"
          onClick={() => {
            api.send(sticker);
            onSent();
          }}
        >
          <img className="size-full object-contain" src={sticker.preview} alt="" />
        </button>
      ))}
    </div>
  );
}
