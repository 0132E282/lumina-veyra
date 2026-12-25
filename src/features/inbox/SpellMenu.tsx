import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

type Props = {
  anchor: DOMRect;
  suggestions: string[];
  onPick: (suggestion: string) => void;
  onIgnore: () => void;
  onAdd: () => void;
  onClose: () => void;
};

const GAP = 4;
const MARGIN = 8;

const item =
  'block min-h-8! w-full cursor-pointer rounded-md! border-0! bg-transparent! px-2.5! py-1.5! text-left text-[14px]! leading-5! text-[#101828]! hover:bg-[#3883f524]! focus:bg-[#3883f524]! focus:outline-0 dark:text-(--ink)!';

/** Word-style spelling menu anchored under a misspelled word (fixed position, flips above when needed). */
export function SpellMenu({ anchor, suggestions, onPick, onIgnore, onAdd, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.left, top: anchor.bottom + GAP });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let top = anchor.bottom + GAP;
    if (top + height > window.innerHeight - MARGIN) top = Math.max(MARGIN, anchor.top - GAP - height);
    const left = Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - width - MARGIN));
    setPos({ left, top });
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [anchor]);

  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Gợi ý chính tả"
      onKeyDown={keys}
      className="fixed z-[1000] min-w-44 rounded-lg border border-[#e4e7ec] bg-white p-1 shadow-[0_4px_16px_rgba(16,24,40,0.14)] dark:border-white/15 dark:bg-[#232834]"
      style={{ left: pos.left, top: pos.top }}
    >
      {suggestions.length ? (
        suggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            role="menuitem"
            className={`${item} font-bold!`}
            onClick={() => onPick(suggestion)}
          >
            {suggestion}
          </button>
        ))
      ) : (
        <div className="px-2.5 py-1.5 text-[14px] text-[#667085] opacity-70 dark:text-(--muted)">Không có gợi ý</div>
      )}
      <div role="separator" className="my-1 h-px bg-[#e4e7ec] dark:bg-white/15" />
      <button type="button" role="menuitem" className={item} onClick={onIgnore}>
        Bỏ qua
      </button>
      <button type="button" role="menuitem" className={item} onClick={onAdd}>
        Thêm vào từ điển
      </button>
    </div>
  );
}
