import type { ReactNode } from 'react';

// A reply the provider cannot quote natively is sent as "> sender\n> quoted text\n\nmessage".
// The legacy "↪ sender: text" first line is still understood for messages sent earlier.
export function splitQuotedText(text: string): { sender: string; quote: string; body: string } | null {
  if (text.startsWith('> ')) {
    const lines = text.split('\n');
    const end = lines.findIndex((line) => !line.startsWith('> '));
    if (end >= 2) return { sender: lines[0]!.slice(2), quote: lines.slice(1, end).map((line) => line.slice(2)).join(' '), body: lines.slice(end).join('\n').replace(/^\n/, '') };
  }
  if (text.startsWith('↪ ') && text.includes('\n')) {
    const end = text.indexOf('\n');
    const head = text.slice(2, end);
    const colon = head.indexOf(': ');
    return { sender: colon > 0 ? head.slice(0, colon) : '', quote: colon > 0 ? head.slice(colon + 2) : head, body: text.slice(end + 1) };
  }
  return null;
}

export function ChatBubbleQuote({ sender, children }: { sender?: string; children: ReactNode }) {
  return <blockquote className="chat-bubble-quote">{sender && <strong>{sender}</strong>}<span>{children}</span></blockquote>;
}
