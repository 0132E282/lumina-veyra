import type { StickerApi } from '@/features/inbox/stickers';
import { useEffect, useLayoutEffect, useRef, useState, createContext } from 'react';
import { moods, paint, renderArt, type Art } from '@/features/inbox/reaction-art';
import type { SavedMedia } from '@/features/inbox/media-library';

export type MediaTarget = {
  account: string;
  media?: () => (string | undefined)[];
  scope: string;
  draft: string;
  send: (files: File[]) => void;
  stickers?: StickerApi;
};
export const MediaContext = createContext<MediaTarget | null>(null);

const base = 'cursor-pointer font-semibold! disabled:opacity-55';
const flat = base + ' border-0!';
const hover = 'hover:bg-(--blue-soft)! hover:text-(--blue)!';
export const pickerStyle = {
  modes: 'flex flex-none items-center gap-1 border-b border-(--line) px-2.5 py-0',
  mode:
    flat +
    ' h-[46px] min-h-8! flex-1 rounded-none! border-b-2! border-b-transparent! bg-transparent! px-1.5! py-0! text-[14px]! text-(--muted)! uppercase ' +
    hover +
    ' aria-pressed:border-b-(--blue)! aria-pressed:text-(--blue)!',
  expand:
    flat +
    ' h-[26px] min-h-8! flex-none rounded-none! border-b-2! border-l! border-b-transparent! border-l-(--line)! bg-transparent! px-1.5! py-0! text-[21px]! text-(--blue)! hover:bg-(--blue-soft)!',
  scroll: 'min-h-0 flex-1 [scrollbar-width:thin] overflow-auto overscroll-contain px-2.5 pt-0 pb-2.5',
  bar: 'flex flex-none items-center gap-1 overflow-x-auto border-t border-(--line) px-2.5 py-1.5',
  emojiGrid: 'grid grid-cols-8 gap-0.5',
  emoji:
    flat +
    ' min-h-9! rounded-md! bg-transparent! p-0! text-[24px]! text-inherit! hover:bg-[#eff6ff]! hover:text-(--blue)!',
  tab:
    flat +
    ' min-h-8! flex-1 rounded-[6px_6px_0_0]! border-b-2! bg-transparent! p-0! text-[18px]! text-inherit! hover:bg-[#f2f4f7]! hover:opacity-100 hover:text-(--blue)!',
  pack:
    flat +
    ' min-h-8! flex-1 rounded-lg! bg-transparent! px-1.5! py-0! text-[13px]! whitespace-nowrap text-inherit! ' +
    hover +
    ' aria-pressed:bg-(--blue-soft)! aria-pressed:text-(--blue)!',
  search: 'flex flex-none items-center gap-1 px-2.5 py-1.5',
  field:
    'w-full min-w-0 rounded-[18px] border border-(--line) bg-(--surface) px-3 py-[7px] text-sm text-(--ink) dark:bg-(--raised)',
  small: flat + ' min-h-8! flex-none rounded-lg! bg-(--blue-soft)! px-1.5! py-0! text-[14px]! text-(--blue)!',
  tile:
    flat + ' block aspect-square min-h-8! min-w-0 rounded-lg! bg-transparent! p-0! text-[14px]! text-inherit! ' + hover,
  plain: flat + ' min-h-8! rounded-lg! bg-transparent! px-1.5! py-0! text-[14px]! text-inherit! ' + hover,
  primary: flat + ' min-h-8! rounded-lg! bg-(--blue)! px-3.5! py-2! text-[14px]! text-white!',
  chip:
    base +
    ' min-h-8! rounded-full! border! border-(--line)! bg-(--surface)! px-2.5! py-1! text-left text-xs! text-(--ink)! enabled:hover:border-[var(--accent,currentColor)]! enabled:hover:bg-(--blue-soft)! enabled:hover:text-(--blue)!',
  card:
    flat +
    ' flex min-h-8! items-center gap-2 rounded-lg! bg-(--blue-soft)! px-3! py-2.5! text-left text-[14px]! text-(--blue)! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!',
  drop:
    base +
    ' flex min-h-[112px]! flex-col items-center justify-center gap-1 rounded-lg! border-2! px-3! py-2.5! text-center text-[14px]! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)! ',
  link:
    flat +
    ' flex min-h-8! items-center gap-2 self-center rounded-lg! bg-transparent! px-1.5! py-0.5! text-left text-[13px]! text-(--blue)! underline focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-(--blue)!',
  owned: flat + ' block aspect-square min-h-8! rounded-lg! bg-(--blue-soft)! p-1! text-center text-xs! text-(--blue)!',
  edit:
    flat +
    ' float-right min-h-5! rounded-lg! bg-transparent! px-1.5! py-0! text-[13px]! text-(--blue)! hover:bg-(--blue-soft)!',
  close: flat + ' min-h-8! rounded-lg! bg-transparent! px-1.5! py-0! text-[22px]! text-inherit! ' + hover,
  add: 'grid gap-2.5',
  agent: 'grid gap-3.5 p-0',
  label: 'grid gap-[5px] text-sm text-(--ink)',
  textarea:
    'box-border w-full resize-y rounded-xl border border-(--line) bg-(--surface) p-2.5 [font:inherit] text-[15px] text-(--ink) dark:bg-(--raised)',
  thumb: 'block h-full w-full rounded-lg object-contain',
};

export function ArtPreview({ art, className }: { art: Art; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) paint(ref.current, art);
  }, [art.pack, art.mood, art.caption]);
  return <canvas className={className} width="192" height="192" ref={ref} />;
}

export function Tile({
  art,
  choose,
  button,
  canvas,
}: {
  art: Art;
  choose: () => void;
  button: string;
  canvas: string;
}) {
  const label = art.caption || moods[art.mood]![1];
  return (
    <button type="button" className={button} title={label} aria-label={label} onClick={choose}>
      <ArtPreview art={art} className={canvas} />
    </button>
  );
}

export function SavedThumb({ item, className = pickerStyle.thumb }: { item: SavedMedia; className?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(item.file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [item.file]);
  return src ? <img className={className} src={src} alt={item.words} /> : null;
}

export function useQuickSend(target: MediaTarget | null, close?: () => void) {
  const active = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [target?.scope],
  );
  function send(item: File | Art, gif: boolean) {
    if (!target || active.current) return;

    const job = new AbortController();
    active.current = job;
    setFailed(false);
    void (item instanceof File ? Promise.resolve(item) : renderArt(item, gif))
      .then((file) => {
        if (job.signal.aborted) return;
        target.send([file]);
        close?.();
      })
      .catch(() => {
        if (!job.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (active.current === job) active.current = null;
      });
  }
  return { send, failed };
}
