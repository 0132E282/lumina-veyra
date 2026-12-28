import { useContext, useState } from 'react';
import { matchesWords, useLibrary } from '@/features/inbox/media-library';
import { moods, suggestions } from '@/features/inbox/reaction-art';
import { MediaContext, pickerStyle, SavedThumb, Tile, useQuickSend } from '@/features/inbox/media-picker-shared';

export function MediaHints() {
  const target = useContext(MediaContext);
  const library = useLibrary(target?.account);
  const { send, failed } = useQuickSend(target);
  const [hidden, hide] = useState('');
  if (!target?.draft || hidden === target.draft) return null;
  const custom = library.filter((item) => matchesWords(item.words, target.draft)).slice(0, 20);
  const hits = suggestions(target.draft).slice(0, 6);
  if (!custom.length && !hits.length) return null;
  return (
    <div
      data-media-hints=""
      className="absolute inset-x-0 bottom-full z-10 box-border flex items-center gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-t-xl border border-b-0 border-l-0 border-(--line) bg-(--surface) px-2 py-1.5 shadow-[0_-4px_14px_#1018281a] [scroll-snap-type:x_proximity] [scrollbar-width:thin]"
      aria-label="Gợi ý sticker và GIF"
    >
      {failed && (
        <span role="alert" className="flex-none text-xs text-[#b42318]">
          Không tạo được ảnh
        </span>
      )}
      {custom.map((saved) => (
        <button
          type="button"
          key={saved.id}
          className="min-h-[38px]! h-[68px] w-[68px] flex-none cursor-pointer [scroll-snap-align:start] rounded-[10px]! border-0! bg-transparent! p-[3px]! text-[14px]! font-semibold! text-(--muted)! hover:bg-(--blue-soft)! focus-visible:bg-(--blue-soft)! focus-visible:outline-2! focus-visible:outline-offset-[-2px]! focus-visible:outline-(--blue)! disabled:opacity-55"
          onClick={() => send(saved.file, saved.gif)}
        >
          <SavedThumb item={saved} />
        </button>
      ))}
      {hits.flatMap((mood) =>
        [false, true].map((gif) => (
          <Tile
            key={mood + String(gif)}
            art={{ mood, pack: 0, caption: gif ? moods[mood]![1] : undefined }}
            button="min-h-[38px]! h-[68px] w-[68px] flex-none cursor-pointer [scroll-snap-align:start] rounded-[10px]! border-0! bg-transparent! p-[3px]! text-[14px]! font-semibold! text-(--muted)! hover:bg-(--blue-soft)! focus-visible:bg-(--blue-soft)! focus-visible:outline-2! focus-visible:outline-offset-[-2px]! focus-visible:outline-(--blue)! disabled:opacity-55"
            canvas={pickerStyle.thumb}
            choose={() => send({ pack: 0, mood, caption: gif ? moods[mood]![1] : undefined }, gif)}
          />
        )),
      )}
      <button
        type="button"
        className="sticky right-0 ml-auto size-7 min-h-[38px]! flex-none cursor-pointer rounded-full! border-0! bg-(--surface)! p-0! text-[18px]! font-semibold! text-(--muted)! shadow-[-6px_0_6px_var(--surface)] focus-visible:outline-2! focus-visible:outline-offset-[-2px]! focus-visible:outline-(--blue)! disabled:opacity-55"
        aria-label="Ẩn gợi ý"
        onClick={() => hide(target.draft)}
      >
        ×
      </button>
    </div>
  );
}
