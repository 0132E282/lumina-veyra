import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import type { Profile } from '@/features/inbox/ProfileAvatar';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type MentionRange = { uid: string; pos: number; len: number };

function Mention({ text, profile, identity }: { text: string; profile?: Profile; identity: string }) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const anchor = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const closeLater = () => {
    cancel();
    timer.current = setTimeout(() => setOpen(false), 160);
  };
  const show = () => {
    cancel();
    const rect = anchor.current?.getBoundingClientRect();
    if (rect)
      setPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 288)),
        top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 125)),
      });
    setOpen(true);
  };
  useEffect(() => {
    setOpen(false);
    return cancel;
  }, [identity]);
  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="inline cursor-pointer border-0 bg-transparent p-0 font-medium text-[#175cd3] hover:underline focus-visible:outline-2 focus-visible:outline-[#2563eb] dark:text-[#9cc3ff]"
        aria-label={`Thông tin ${text}`}
        aria-expanded={open}
        {...(open && { 'aria-describedby': tooltipId })}
        onMouseEnter={show}
        onMouseLeave={closeLater}
        onFocus={show}
        onBlur={closeLater}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setOpen(false);
            anchor.current?.focus();
          }
        }}
      >
        {text}
      </button>
      {open &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            onMouseEnter={cancel}
            onMouseLeave={closeLater}
            style={{ position: 'fixed', left: position.left, top: position.top, zIndex: 10000 }}
            className="flex w-[280px] max-w-[calc(100vw-16px)] gap-3 rounded-xl border border-(--line) bg-(--surface) p-3 text-sm text-(--ink) shadow-lg"
          >
            <ConversationAvatar name={profile?.name ?? text.slice(1)} image={profile?.image} />
            <span className="min-w-0">
              <strong className="block break-words">{profile?.name ?? text.slice(1)}</strong>
              <span className="text-(--muted)">
                {profile ? 'Hồ sơ Zalo trong hội thoại' : 'Chưa có thông tin hồ sơ cho thẻ này'}
              </span>
            </span>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Ranges refer to UTF-16 code units of the original provider text. */
export function renderMentions(
  segment: string,
  offset: number,
  ranges: readonly MentionRange[],
  profiles: ReadonlyMap<string, Profile> | null = null,
  scope: string,
): ReactNode {
  const end = offset + segment.length;
  const valid = ranges
    .filter(
      (m) =>
        /^[1-9]\d{0,127}$/.test(m.uid) &&
        Number.isSafeInteger(m.pos) &&
        Number.isSafeInteger(m.len) &&
        m.pos >= offset &&
        m.len > 1 &&
        m.pos + m.len <= end,
    )
    .sort((a, b) => a.pos - b.pos);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const mention of valid) {
    const start = mention.pos - offset;
    const tag = segment.slice(start, start + mention.len);
    if (start < cursor || !tag.startsWith('@')) continue;
    nodes.push(
      segment.slice(cursor, start),
      <Mention
        key={`${mention.pos}:${mention.uid}`}
        text={tag}
        profile={profiles?.get(mention.uid)}
        identity={JSON.stringify([scope, mention.uid])}
      />,
    );
    cursor = start + mention.len;
  }
  nodes.push(segment.slice(cursor));
  return nodes;
}
