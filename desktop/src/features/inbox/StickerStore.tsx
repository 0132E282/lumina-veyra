// Tab Zalo trong bảng biểu cảm: bộ đã thêm, bấm để gửi. Thêm bộ mới ở trang Chợ sticker.
import { useState } from 'react';
import { pickerStyle } from '@/features/inbox/media-picker-shared';
import { openStickerMarket, savedPacks, type StickerApi, type StickerPack } from '@/features/inbox/stickers';

// Sticker đã tải giữ trong bộ nhớ để mở lại không tải nữa.
const loaded = new Map<string, StickerPack>();

export function StickerStore({ api, close }: { api: StickerApi; close: () => void }) {
  const [open, setOpen] = useState<StickerPack | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const packs = savedPacks();

  async function show(cid: string) {
    const known = loaded.get(cid);
    if (known) return setOpen(known);
    setBusy(true);
    setError('');
    try {
      const pack = await api.pack(cid);
      loaded.set(cid, pack);
      setOpen(pack);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }

  if (open)
    return (
      <div className={pickerStyle.scroll}>
        <div className="flex items-center gap-2 py-2">
          <button type="button" className={pickerStyle.small} onClick={() => setOpen(null)}>
            ← Kho
          </button>
          <b className="min-w-0 flex-1 truncate text-sm">{open.name}</b>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {open.stickers.map((sticker) => (
            <button
              type="button"
              key={sticker.id}
              className={pickerStyle.tile}
              aria-label="Gửi sticker"
              onClick={() => {
                api.send(sticker);
                close();
              }}
            >
              <img className={pickerStyle.thumb} src={sticker.preview} alt="" />
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <div className={pickerStyle.scroll}>
      <button
        type="button"
        className={pickerStyle.primary + ' mt-2 w-full'}
        onClick={() => {
          close();
          openStickerMarket();
        }}
      >
        Mở chợ sticker
      </button>
      {error && <small role="alert">{error}</small>}
      {!packs.length && <small>Kho đang trống. Mở chợ để thêm bộ.</small>}
      <div className="mt-2 grid grid-cols-3 gap-2">
        {packs.map((pack) => (
          <button
            type="button"
            key={pack.cid}
            className={pickerStyle.plain + ' flex flex-col items-center gap-1 border! border-(--line)! py-2!'}
            disabled={busy}
            onClick={() => void show(pack.cid)}
          >
            <img className="size-16 object-contain" src={pack.cover} alt="" />
            <span className="w-full truncate text-xs">{pack.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
