import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';
import { emojis, react, reactionKey, readReactions, subscribeReactions, type ReactionTarget } from '@/features/inbox/reactions';

const names = ['Thích', 'Yêu thích', 'Haha', 'Ngạc nhiên', 'Buồn', 'Phẫn nộ'];

export function MessageReactions({ target, icons }: { target: ReactionTarget; icons?: string }) {
  const key = reactionKey(target);
  const values = useSyncExternalStore(useCallback(fn => subscribeReactions(key, fn), [key]), () => readReactions(key));
  const display = new Set(values?.values());
  for (const icon of icons?.match(/👍|❤️?|😂|😆|😮|😢|😡/gu) ?? []) display.add(icon === '😆' ? '😂' : icon);
  const mine = values?.get('self');
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const outside = (e: PointerEvent) => {
      if (!picker.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); trigger.current?.focus(); } };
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

  return <>
    <button type="button" ref={trigger} className={'reaction-trigger' + (display.size || busy || error || position ? ' visible' : '')}
      aria-label="Thả cảm xúc" aria-expanded={!!position} disabled={busy} title="Thả cảm xúc"
      onClick={e => {
        const box = e.currentTarget.getBoundingClientRect();
        setError(false);
        setPosition(position ? null : { top: box.top > 62 ? box.top - 54 : box.bottom + 6,
          left: Math.max(6, Math.min(innerWidth - 258, box.left - 110)) });
      }}>
      {busy ? '…' : display.size ? <>{[...display].slice(0, 3).join('')}{values && values.size > 1 && <small>{values.size}</small>}</> : <Icon name="smile" size={16} />}
    </button>
    {error && <span className="reaction-error" role="alert">Không thể thả cảm xúc</span>}
    {position && createPortal(<div ref={picker} className="reaction-picker" style={position} role="group" aria-label="Chọn cảm xúc">
      {emojis.map((emoji, i) => <button type="button" key={emoji} aria-pressed={mine === emoji}
        title={mine === emoji ? 'Gỡ cảm xúc' : names[i]} aria-label={mine === emoji ? 'Gỡ cảm xúc' : names[i]}
        onClick={() => void choose(emoji)}>{emoji}</button>)}
    </div>, document.body)}
  </>;
}
