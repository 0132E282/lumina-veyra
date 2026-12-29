import { Icon } from '@/components/Icon';
import { quickLikeAction } from '@/features/inbox/quick-like';
import {
  emojis,
  react,
  reactionKey,
  readReactions,
  subscribeReactions,
  type ReactionTarget,
} from '@/features/inbox/reactions';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const names = ['Thích', 'Yêu thích', 'Haha', 'Ngạc nhiên', 'Buồn', 'Phẫn nộ'];

// Vị trí nút theo kiểu bong bóng: tin của mình nằm lệch về bên trái, ảnh/nhãn dán dùng vị trí riêng.
const triggerBase =
  "absolute z-[1] inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-full border border-[#e4e7ec] bg-white p-0 text-xs! leading-none! text-[#8a97a8]! opacity-0 shadow-[0_1px_4px_rgba(16,24,40,.14)] hover:text-(--blue)! data-[liked]:border-(--blue) data-[liked]:text-(--blue)! dark:border-(--line) dark:bg-(--raised) before:absolute before:-inset-1 before:content-[''] focus-visible:opacity-100 group-hover/row:opacity-100 data-[visible]:opacity-100 [@media(hover:none)]:opacity-100";
const triggerPlace = (own: boolean, media: boolean) =>
  media
    ? 'bottom-[6px] min-h-[26px] min-w-[26px] ' + (own ? 'right-auto left-0' : 'right-0')
    : '-bottom-3 min-h-[24px] min-w-[24px] ' + (own ? 'right-auto -left-2' : '-right-2');

export function MessageReactions({
  target,
  icons,
  own = false,
  media = false,
}: {
  target: ReactionTarget;
  icons?: string;
  own?: boolean;
  media?: boolean;
}) {
  const key = reactionKey(target);
  const values = useSyncExternalStore(
    useCallback((fn) => subscribeReactions(key, fn), [key]),
    () => readReactions(key),
  );
  const display = new Set(values?.values());
  for (const icon of icons?.match(/👍|❤️?|😂|😆|😮|😢|😡/gu) ?? []) display.add(icon === '😆' ? '😂' : icon);
  const mine = values?.get('self');
  const action = quickLikeAction(mine, display);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const outside = (event: PointerEvent) => {
      if (!picker.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    picker.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [position]);

  async function choose(emoji: string) {
    if (busy) return;
    setBusy(true);
    setPosition(null);
    trigger.current?.focus({ preventScroll: true });
    const ok = await react(target, emoji === mine ? '' : emoji).catch(() => false);
    setError(!ok);
    setBusy(false);
  }

  function openPicker(box: DOMRect) {
    setError(false);
    setPosition(
      position
        ? null
        : {
            top: box.top > 62 ? box.top - 54 : box.bottom + 6,
            left: Math.max(6, Math.min(innerWidth - 258, box.left - 110)),
          },
    );
  }

  const label = action === 'unlike' ? 'Bỏ thích' : action === 'like' ? 'Thích' : 'Thả cảm xúc';
  function renderReactionSummary() {
    return (
      <button
        type="button"
        ref={trigger}
        className={triggerBase + ' ' + triggerPlace(own, media)}
        {...(action === 'unlike' && { 'data-liked': '' })}
        {...((display.size || busy || error || position) && { 'data-visible': '' })}
        aria-label={label}
        aria-expanded={!!position}
        {...(action === 'open' && { 'aria-haspopup': 'true' })}
        disabled={busy}
        title={label}
        onClick={(event) => {
          setError(false);
          if (action === 'like') void choose(emojis[0]);
          else if (action === 'unlike') void choose(mine!);
          else openPicker(event.currentTarget.getBoundingClientRect());
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          openPicker(event.currentTarget.getBoundingClientRect());
        }}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' && event.shiftKey) || event.key === 'ArrowUp') {
            event.preventDefault();
            openPicker(event.currentTarget.getBoundingClientRect());
          }
        }}
      >
        {busy ? (
          '…'
        ) : display.size ? (
          <>
            {[...display].slice(0, 3).join('')}
            {values && values.size > 1 && <small>{values.size}</small>}
          </>
        ) : (
          <Icon name="thumb" size={15} />
        )}
      </button>
    );
  }
  return (
    <>
      {renderReactionSummary()}
      {error && (
        <span className="block rounded-[5px] bg-white px-1.5 py-[3px] text-xs text-[#b91c1c]" role="alert">
          Không thể thả cảm xúc
        </span>
      )}
      {position &&
        createPortal(
          <div
            ref={picker}
            className="fixed z-[10000] flex w-[252px] max-w-[calc(100vw-12px)] rounded-[28px] border border-[#e4e7ec] bg-white p-1 shadow-[0_5px_24px_#13254129] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)"
            style={position}
            role="group"
            aria-label="Chọn cảm xúc"
          >
            {emojis.map((emoji, index) => (
              <button
                type="button"
                key={emoji}
                className="h-[38px] min-w-0 flex-1 cursor-pointer rounded-full border-0 bg-transparent p-0 text-[23px]! hover:bg-[#e7f0ff] aria-pressed:bg-[#e7f0ff]"
                aria-pressed={mine === emoji}
                title={mine === emoji ? 'Gỡ cảm xúc' : names[index]}
                aria-label={mine === emoji ? 'Gỡ cảm xúc' : names[index]}
                onClick={() => void choose(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
