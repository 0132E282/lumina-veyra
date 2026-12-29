import { highlightCode } from '@/features/inbox/highlightCode';
import { GALLERY, GALLERY_CARD, PickCart, PickCode, PickImage, ViewLink } from '@/features/shopping/ShopQr';
import { linksIn } from '@/features/shopping/suggest';
import { openExternalLink } from '@/shared/external-link';
import { Fragment, useState, type ReactNode } from 'react';

// Light markdown as the Discord page hands it over: **bold**, *italic*, ~~strike~~, `code`, ```code blocks```, "# " headings, "• " bullets and links.
const INLINE =
  /(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\s][^*\n]*\*|`[^`\n]+`|https?:\/\/[^\s<>)]+)/;

const linkClass =
  'text-[#175cd3] underline-offset-2 hover:underline dark:text-[#9cc3ff] dark:underline dark:decoration-current/60 dark:visited:text-[#9cc3ff] dark:hover:text-white';
const mentionClass = 'rounded bg-[#e0eaff] px-0.5 font-medium text-[#175cd3] dark:bg-(--blue-soft) dark:text-[#9cc3ff]';
const codeClass =
  'rounded border border-[#d0d5dd] bg-[#f2f4f7] px-1 font-mono text-[0.92em] dark:border-(--line) dark:bg-(--raised)';

function withMentions(text: string, mentions: string[], base: string): ReactNode[] {
  if (!mentions.length) return [text];
  const escaped = [...mentions]
    .sort((left, right) => right.length - left.length)
    .map((entry) => entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`(${escaped.join('|')})`)).map((part, index) =>
    mentions.includes(part) ? (
      <span key={`${base}-m${index}`} className={mentionClass}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function inline(text: string, mentions: string[], base: string): ReactNode[] {
  return text.split(INLINE).map((piece, index) => {
    const key = `${base}-${index}`;
    if (index % 2 === 0) return <Fragment key={key}>{withMentions(piece, mentions, key)}</Fragment>;
    return inlineToken(piece, mentions, key);
  });
}

function inlineToken(piece: string, mentions: string[], key: string): ReactNode {
  if (piece.startsWith('[')) {
    const split = piece.indexOf('](');
    const target = piece.slice(split + 2, -1);
    return (
      <a
        key={key}
        href={target}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
        onClick={(event) => openExternalLink(event, target)}
      >
        {piece.slice(1, split)}
      </a>
    );
  }
  if (piece.startsWith('**')) return <strong key={key}>{inline(piece.slice(2, -2), mentions, key)}</strong>;
  if (piece.startsWith('~~')) return <s key={key}>{inline(piece.slice(2, -2), mentions, key)}</s>;
  if (piece.startsWith('`'))
    return (
      <code key={key} className={codeClass}>
        {piece.slice(1, -1)}
      </code>
    );
  if (piece.startsWith('*')) return <em key={key}>{inline(piece.slice(1, -1), mentions, key)}</em>;
  const address = piece.replace(/[.,!?;:]+$/, '');
  return (
    <Fragment key={key}>
      <a
        href={address}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
        onClick={(event) => openExternalLink(event, address)}
      >
        {address}
      </a>
      {piece.slice(address.length)}
    </Fragment>
  );
}

const TABLE_RULE = /^\s*\|?(\s*:?-{3,}:?\s*\|)+(\s*:?-{3,}:?\s*)?$/;
const isRow = (line: string) => line.trim().startsWith('|');
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
const cellClass = 'border border-[#d0d5dd] px-2 py-1 text-left align-top dark:border-(--line)';

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  // A long block (a JSON list, a script) starts folded so it does not push the whole conversation out of view.
  const long = code.split('\n').length > 14;
  const [open, setOpen] = useState(!long);
  return (
    <div className="group/code relative my-1">
      <pre
        className={
          'm-0 overflow-x-auto rounded-md border border-[#d0d5dd] bg-[#f2f4f7] px-3 py-2 pr-14 font-mono text-[13px] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] dark:border-(--line) dark:bg-(--raised) ' +
          (open ? '' : 'max-h-56 overflow-y-hidden')
        }
      >
        {highlightCode(code, language)}
      </pre>
      <button
        type="button"
        className={
          'absolute top-1.5 right-1.5 cursor-pointer rounded-md border border-[#d0d5dd] bg-white/90 px-1.5 py-0.5 text-xs font-medium text-[#344054] shadow-sm transition-opacity duration-150 group-focus-within/code:opacity-100 group-hover/code:opacity-100 hover:text-[#175cd3] focus-visible:opacity-100 motion-reduce:transition-none dark:border-(--line) dark:bg-(--surface) dark:text-(--muted) [@media(hover:none)]:opacity-100 ' +
          (copied ? 'opacity-100' : 'opacity-0')
        }
        aria-label="Sao chép đoạn code"
        onClick={() => {
          void navigator.clipboard.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? 'Đã chép' : 'Chép'}
      </button>
      {long && (
        <button
          type="button"
          className="mt-0.5 cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-[#175cd3] dark:text-(--blue)"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Thu gọn' : `Xem hết (${code.split('\n').length} dòng)`}
        </button>
      )}
    </div>
  );
}

// Bảng mà cột đầu toàn là link (danh sách sản phẩm, địa chỉ…) thì vẽ thành thẻ cho dễ chọn.
const LINK_CELL = /^\**\[[^\]]+\]\(https?:\/\/[^)\s]+\)\**$/;
const isProductList = (rows: string[]) => rows.length > 0 && rows.every((row) => LINK_CELL.test(cells(row)[0] ?? ''));

type Product = { name: string; url?: string; price?: string; note?: string };

/** Khối ```products là mảng JSON; chưa đủ hoặc sai dạng thì trả `null`. */
function products(code: string): Product[] | null {
  try {
    const rows: unknown = JSON.parse(code);
    return Array.isArray(rows) ? rows.filter((row): row is Product => typeof row?.name === 'string') : null;
  } catch {
    return null;
  }
}

function productCard(item: Product, key: number) {
  const link = typeof item.url === 'string' && item.url.startsWith('https://') ? item.url : null;
  const found = link ? linksIn(link)[0] : null;
  const pick = found ? { ...found, name: item.name, label: item.name } : null;
  return (
    <span key={key} className={GALLERY_CARD + ' [overflow-wrap:anywhere]'}>
      {link && <PickImage link={link} />}
      <strong className="text-[15px] leading-snug">{item.name}</strong>
      <span className="flex items-start gap-3 border-b border-(--line) pb-2">
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          {cardField('Giá tham khảo', String(item.price || 'chưa rõ'), 0)}
          {item.note && cardField('Ghi chú', String(item.note), 1)}
        </span>
        {pick && <PickCode pick={pick} />}
      </span>
      {pick ? <PickCart pick={pick} /> : link && <ViewLink link={link} />}
    </span>
  );
}

function fenceBlock(language: string, code: string, unfinished: boolean, key: string) {
  if (language !== 'products') return <CodeBlock key={key} language={language} code={code} />;
  const rows = products(code);
  if (rows)
    return (
      <span key={key} className={GALLERY + ' my-2 whitespace-normal'}>
        {rows.map(productCard)}
      </span>
    );
  if (!unfinished) return <CodeBlock key={key} language="json" code={code} />;
  return (
    <span key={key} className="block text-(--muted)">
      Đang tải sản phẩm…
    </span>
  );
}

/** Một dòng thông tin trong thẻ; giá được làm nổi. */
function cardField(label: string, value: ReactNode, key: number) {
  const price = /giá/i.test(label);
  return (
    <span key={key} className="block text-[13px] leading-snug">
      <span className="block text-xs text-(--muted)">{label}</span>
      <span className={price ? 'block text-[15px] font-bold text-(--blue)' : 'block'}>{value}</span>
    </span>
  );
}

function cardList(head: string[], rows: string[], mentions: string[], base: string) {
  return (
    <span key={base} className={GALLERY + ' my-2 whitespace-normal'}>
      {rows.map((row, line) => {
        const [title = '', ...fields] = cells(row);
        const [pick] = linksIn(title);
        const link = /\((https:[^)\s]+)\)/.exec(title)?.[1] ?? null;
        return (
          <span key={line} className={GALLERY_CARD + ' [overflow-wrap:anywhere]'}>
            {link && <PickImage link={link} />}
            <strong className="text-[15px] leading-snug">{inline(title, mentions, `${base}-${line}`)}</strong>
            <span className="flex items-start gap-3 border-b border-(--line) pb-2">
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                {fields.map((field, at) =>
                  cardField(head[at + 1] ?? '', inline(field, mentions, `${base}-${line}-${at}`), at),
                )}
              </span>
              {pick && <PickCode pick={pick} />}
            </span>
            {pick ? <PickCart pick={pick} /> : link && <ViewLink link={link} />}
          </span>
        );
      })}
    </span>
  );
}

function markdownTable(lines: string[], index: number, mentions: string[]) {
  const line = lines[index]!;
  let end = index + 2;
  while (end < lines.length && isRow(lines[end]!)) end += 1;
  const head = cells(line);
  const rows = lines.slice(index + 2, end);
  if (isProductList(rows)) return { end, element: cardList(head, rows, mentions, `t${index}`) };
  const element = (
    <span key={`t${index}`} className="my-1 block overflow-x-auto whitespace-normal">
      <table className="border-collapse text-[0.92em]">
        <thead>
          <tr>
            {head!.map((cell, at) => (
              <th key={at} className={cellClass + ' font-semibold'}>
                {inline(cell, mentions, `t${index}-h${at}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, line) => {
            const fields = cells(row);
            return (
              <tr key={line}>
                {head!.map((_, at) => (
                  <td key={at} className={cellClass}>
                    {inline(fields[at] ?? '', mentions, `t${index}-${line}-${at}`)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </span>
  );
  return { end, element };
}

function markdownLine(lines: string[], index: number, mentions: string[]) {
  const line = lines[index]!;
  const heading = /^#{1,3} (.+)$/.exec(line);
  const bullet = /^(\s*)[-*] (.+)$/.exec(line);
  return bullet ? (
    <span key={`l${index}`} className="flex gap-2" style={{ paddingLeft: bullet[1]!.length * 6 }}>
      <span aria-hidden="true">•</span>
      <span className="min-w-0 flex-1">{inline(bullet[2]!, mentions, `l${index}`)}</span>
    </span>
  ) : heading ? (
    <strong key={`l${index}`} className="block text-base">
      {inline(heading[1]!, mentions, `l${index}`)}
    </strong>
  ) : (
    <Fragment key={`l${index}`}>
      {inline(line, mentions, `l${index}`)}
      {index < lines.length - 1 && !(lines[index + 1] ?? '').trimStart().startsWith('```') ? '\n' : ''}
    </Fragment>
  );
}

/** A message or embed text that carries light markdown, drawn like the service itself draws it. */
export function RichMessageText({ text, mentions = [] }: { text: string; mentions?: string[] }) {
  const blocks: ReactNode[] = [];
  const lines = text.split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.trimStart().startsWith('```')) {
      const end = lines.findIndex((entry, position) => position > index && entry.trimStart().startsWith('```'));
      const last = end === -1 ? lines.length : end;
      const language = line.trimStart().slice(3).trim().split(/\s/)[0] ?? '';
      blocks.push(fenceBlock(language, lines.slice(index + 1, last).join('\n'), end === -1, `b${index}`));
      index = last + 1;
      continue;
    }
    // Bảng kiểu markdown: hàng tiêu đề, hàng gạch ---, rồi các hàng dữ liệu.
    if (isRow(line) && TABLE_RULE.test(lines[index + 1] ?? '')) {
      const table = markdownTable(lines, index, mentions);
      blocks.push(table.element);
      index = table.end;
      continue;
    }
    blocks.push(markdownLine(lines, index, mentions));
    index += 1;
  }
  return <>{blocks}</>;
}

/** An Agent reply that is nothing but JSON is shown as an indented code block (with the copy button) instead of one long line of text. */
export function agentReplyText(text: string) {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed) || !/[\]}]$/.test(trimmed)) return text;
  try {
    return '```json\n' + JSON.stringify(JSON.parse(trimmed), null, 2) + '\n```';
  } catch {
    return text;
  }
}
