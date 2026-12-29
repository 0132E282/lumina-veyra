// Trang Chợ sticker: duyệt bộ công khai và thêm vào kho. Gửi thì mở bảng biểu cảm trong hội thoại.
import { useEffect, useState } from 'react';
import { ui } from '@/components/ui';
import {
  savedPacks,
  savePacks,
  type SavedPack,
  type StickerApi,
  type StickerPack,
  type StickerSection,
} from '@/features/inbox/stickers';

// Giữ trong bộ nhớ để mở lại không tải nữa.
let sectionsCache: StickerSection[] | null = null;
const packs = new Map<string, StickerPack>();

const message = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));

export function StickerMarket({ api }: { api: Pick<StickerApi, 'store' | 'pack'> }) {
  const [sections, setSections] = useState(sectionsCache);
  const [mine, setMine] = useState(savedPacks);
  const [open, setOpen] = useState<StickerPack | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (sectionsCache) return;
    api
      .store()
      .then((value) => setSections((sectionsCache = value)))
      .catch((problem) => setError(message(problem)));
  }, []);

  async function show(source: string) {
    if (busy) return;
    setError('');
    const known = packs.get(source);
    if (known) return setOpen(known);
    setBusy(source);
    try {
      const pack = await api.pack(source);
      packs.set(pack.cid, pack);
      setOpen(pack);
      setLink('');
    } catch (problem) {
      setError(message(problem));
    } finally {
      setBusy('');
    }
  }
  function keep(next: SavedPack[]) {
    savePacks(next);
    setMine(next);
  }
  const added = !!open && mine.some((item) => item.cid === open.cid);
  const grid = (list: SavedPack[]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
      {list.map((pack) => (
        <button
          type="button"
          key={pack.cid}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-(--line) bg-(--surface) p-3 text-(--ink) transition-colors hover:border-(--blue) hover:bg-(--blue-soft) aria-busy:animate-pulse aria-busy:border-(--blue)"
          aria-busy={busy === pack.cid}
          onClick={() => void show(pack.cid)}
        >
          <img className="size-20 object-contain" src={pack.cover} alt="" />
          <span className="w-full truncate text-[13px] font-semibold">
            {busy === pack.cid ? 'Đang tải…' : pack.name}
          </span>
        </button>
      ))}
    </div>
  );

  function renderPackActions() {
    return (
      <header className="flex flex-wrap items-center gap-3 border-b border-(--line) px-6 py-4">
        {open && (
          <button type="button" className={ui.btnSecondary} onClick={() => setOpen(null)}>
            ← Chợ
          </button>
        )}
        <h1 className="m-0 min-w-0 flex-1 truncate text-[22px]">{open ? open.name : 'Chợ sticker'}</h1>
        {open && (
          <button
            type="button"
            className={added ? ui.btnSecondary : ui.btnPrimary}
            onClick={() =>
              keep(
                added
                  ? mine.filter((item) => item.cid !== open.cid)
                  : [{ cid: open.cid, name: open.name, cover: open.stickers[0]!.preview }, ...mine],
              )
            }
          >
            {added ? 'Gỡ khỏi kho' : 'Thêm vào kho'}
          </button>
        )}
      </header>
    );
  }
  return (
    <main className="box-border flex h-screen min-h-0 w-full flex-col bg-(--surface) text-(--ink)">
      {renderPackActions()}
      <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
        {error && (
          <p className="mt-0 text-sm text-[#d54646]" role="alert">
            {error}
          </p>
        )}
        {open ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
            {open.stickers.map((sticker) => (
              <img
                key={sticker.id}
                className="aspect-square w-full rounded-2xl object-contain p-2"
                src={sticker.preview}
                alt=""
              />
            ))}
          </div>
        ) : (
          <>
            <form
              className="mb-5 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void show(link);
              }}
            >
              <input
                className="min-w-0 flex-1 rounded-full border border-(--line) bg-(--surface) px-4 py-2 text-sm text-(--ink) outline-none focus:border-(--blue)"
                aria-label="Link bộ sticker"
                placeholder="Dán link một bộ từ stickers.zaloapp.com…"
                value={link}
                onChange={(event) => setLink(event.target.value)}
              />
              <button type="submit" className={ui.btnPrimary} disabled={!link.trim() || !!busy}>
                Mở
              </button>
            </form>
            {!!mine.length && (
              <section className="mb-6">
                <h4 className="mt-0 mb-3 text-[15px]">Kho của tôi</h4>
                {grid(mine)}
              </section>
            )}
            {sections?.map((section) => (
              <section key={section.title} className="mb-6">
                <h4 className="mt-0 mb-3 text-[15px]">{section.title}</h4>
                {grid(section.packs)}
              </section>
            ))}
            {!sections && !error && <p className="text-sm text-(--muted)">Đang tải chợ sticker…</p>}
          </>
        )}
      </div>
    </main>
  );
}
