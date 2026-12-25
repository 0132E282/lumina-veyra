import type { ReactNode } from 'react';
import { openExternalLink } from '@/shared/external-link';

export type LinkPreview = { title: string; description: string; image?: string };

export function legacyLinkText(text: string) {
  return /^\[https?:\/\/[\s\S]+\]$/i.test(text) ? text.slice(1, -1) : text;
}

export function messageUrls(text: string) {
  const links = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    let href = match[0].replace(/[.,!?;:]+$/, '');
    if (href.endsWith(')') && !href.includes('(')) href = href.slice(0, -1);
    if (href.endsWith(']') && !href.includes('[')) href = href.slice(0, -1);
    try {
      const url = new URL(href);
      if (!url.username && !url.password) links.push({ href, host: url.hostname, start: match.index });
    } catch {
      // Keep malformed addresses as regular text.
    }
  }
  return links;
}

const blue = 'text-[#0068ff] hover:underline dark:text-[#9cc3ff]';

export function MessageLinks({ text, preview, renderText }: { text: string; preview?: LinkPreview | null; renderText?: (text: string, offset: number) => ReactNode }) {
  const links = messageUrls(text);
  const first = links[0];
  if (!first) return <p>{renderText ? renderText(text, 0) : text}</p>;
  let offset = 0;
  const body = links.map(({ href, start }) => {
    const before = renderText ? renderText(text.slice(offset, start), offset) : text.slice(offset, start);
    offset = start + href.length;
    return (
      <span key={start}>
        {before}
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={blue}
          onClick={(event) => openExternalLink(event, href)}
        >
          {href}
        </a>
      </span>
    );
  });
  return (
    <div className="w-[374px] max-w-full min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {body}
      {renderText ? renderText(text.slice(offset), offset) : text.slice(offset)}
      <a
        href={first.href}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 grid gap-1 whitespace-normal text-sm"
        onClick={(event) => openExternalLink(event, first.href)}
      >
        {preview?.image && (
          <img src={preview.image} alt="" className="mb-1 aspect-video w-full rounded-md object-cover" />
        )}
        {preview?.title && <strong className="line-clamp-2 font-semibold">{preview.title}</strong>}
        {preview?.description && (
          <span className="line-clamp-2 text-[#596982] dark:text-(--muted)">{preview.description}</span>
        )}
        <span className={blue}>{first.host}</span>
      </a>
    </div>
  );
}
