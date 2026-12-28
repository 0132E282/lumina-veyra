import type { ReactNode } from 'react';

// A reply the provider cannot quote natively is sent as "↪ sender: quoted text\nmessage".
// The older "> sender\n> quoted text\n\nmessage" form is still understood for messages sent earlier.
export function splitQuotedText(text: string): { sender: string; quote: string; body: string } | null {
  if (text.startsWith('> ')) {
    const lines = text.split('\n');
    const end = lines.findIndex((line) => !line.startsWith('> '));
    if (end >= 2)
      return {
        sender: lines[0]!.slice(2),
        quote: lines
          .slice(1, end)
          .map((line) => line.slice(2))
          .join(' '),
        body: lines.slice(end).join('\n').replace(/^\n/, ''),
      };
  }
  if (text.startsWith('↪ ') && text.includes('\n')) {
    const end = text.indexOf('\n');
    const head = text.slice(2, end);
    const colon = head.indexOf(': ');
    return {
      sender: colon > 0 ? head.slice(0, colon) : '',
      quote: colon > 0 ? head.slice(colon + 2) : head,
      body: text.slice(end + 1),
    };
  }
  return null;
}

export function ChatBubbleQuote({
  sender,
  children,
  onJump,
}: {
  sender?: string;
  children: ReactNode;
  /** Makes the quote clickable (the answered message is scrolled into view). */ onJump?: () => void;
}) {
  return (
    <blockquote
      onClick={onJump}
      role={onJump ? 'button' : undefined}
      tabIndex={onJump ? 0 : undefined}
      onKeyDown={
        onJump
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onJump();
              }
            }
          : undefined
      }
      className={
        (onJump ? 'cursor-pointer hover:bg-[rgb(0_104_255/18%)] dark:hover:bg-black/35 ' : '') +
        'mx-0 mt-0 mb-2 grid gap-0.5 rounded border-l-[3px] border-l-[#0068ff] bg-[rgb(0_104_255/12%)] px-2.5 py-2 text-sm leading-[1.4] [overflow-wrap:anywhere] text-[#475467] dark:border-l-[#7ea6dc] dark:bg-black/25'
      }
    >
      {sender && <strong className="text-[13px] text-[#101828] dark:text-white">{sender}</strong>}
      <span className="text-[#475467] dark:text-[#d0d5dd]">{children}</span>
    </blockquote>
  );
}
