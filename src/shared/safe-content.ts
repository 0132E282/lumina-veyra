// Allowlist-based email HTML sanitizer. It REBUILDS output from known-safe tokens instead of
// filtering the input: unrecognized tags are dropped, attributes are discarded except a vetted
// <a href>, images/remote loads are never emitted (blocked by default), text is escaped.
// Render the result only inside a sandboxed container; the native side still enforces its own checks.

const ALLOWED = new Set([
  'a',
  'b',
  'i',
  'u',
  'em',
  'strong',
  'p',
  'br',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'div',
  'span',
  'hr',
  // Layout tags of newsletters: kept (without attributes) so rows and sections stay on separate lines.
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'center',
  'section',
  'article',
  'header',
  'footer',
  'figure',
  'figcaption',
]);
const VOID = new Set(['br', 'hr']);
// Content of these tags is dropped entirely, not just the tags.
const DROP_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'template',
  'svg',
  'math',
  'noscript',
  'head',
  'title',
]);
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

export interface SanitizeResult {
  html: string;
  blockedImages: number;
  blockedLinks: number;
}

export function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:[a-zA-Z]{2,8}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Returns a normalized URL only for allowlisted schemes; control chars/whitespace tricks are rejected. */
// Control chars, whitespace, zero-width and line separators that browsers ignore inside URL schemes.
const STRIP_CHARS = new RegExp('[\\u0000-\\u0020\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\ufeff]', 'g');

export function safeHref(raw: string): string | null {
  const value = raw.replace(STRIP_CHARS, '');
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(value);
  if (!match) return null; // relative or scheme-less links are not allowed in email content
  return SAFE_SCHEMES.has(match[1]!.toLowerCase()) ? value : null;
}

function readTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let index = from; index < html.length; index++) {
    const character = html[index]!;
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === '>') return index;
  }
  return -1;
}

function attr(tagSource: string, name: string): string | null {
  const re = new RegExp(`(?:^|[\\s/"'])${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = re.exec(tagSource);
  return match ? (match[2] ?? match[3] ?? match[4] ?? '') : null;
}

export function sanitizeEmailHtml(input: string): SanitizeResult {
  let out = '';
  let blockedImages = 0;
  let blockedLinks = 0;
  const stack: string[] = [];
  let index = 0;
  while (index < input.length) {
    const lt = input.indexOf('<', index);
    if (lt === -1) {
      out += escapeText(input.slice(index));
      break;
    }
    out += escapeText(input.slice(index, lt));
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      index = end === -1 ? input.length : end + 3;
      continue;
    }
    const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(input.slice(lt, lt + 40));
    if (!match) {
      // "<" not starting a tag (or "<!doctype", "<?xml"): treat as inert text up to next ">" if present.
      const gt = input.indexOf('>', lt);
      if (input[lt + 1] === '!' || input[lt + 1] === '?') {
        index = gt === -1 ? input.length : gt + 1;
      } else {
        out += '&lt;';
        index = lt + 1;
      }
      continue;
    }
    const closing = match[1] === '/';
    const name = match[2]!.toLowerCase();
    const end = readTagEnd(input, lt + match[0].length);
    if (end === -1) {
      index = input.length; // unterminated tag: drop the rest instead of guessing
      break;
    }
    const source = input.slice(lt + match[0].length, end);
    index = end + 1;
    if (!closing && DROP_CONTENT.has(name)) {
      const closeRe = new RegExp(`</${name}\\s*>`, 'i');
      const rest = input.slice(index);
      const found = closeRe.exec(rest);
      index = found ? index + found.index + found[0].length : input.length;
      continue;
    }
    if (name === 'img') {
      if (!closing) blockedImages++;
      continue;
    }
    if (!ALLOWED.has(name)) continue;
    if (closing) {
      const idx = stack.lastIndexOf(name);
      if (idx !== -1) {
        while (stack.length > idx) out += `</${stack.pop()}>`;
      }
      continue;
    }
    if (name === 'a') {
      const href = attr(source, 'href');
      const safe = href === null ? null : safeHref(href);
      if (safe === null) {
        if (href !== null) blockedLinks++;
        out += '<a>';
      } else {
        out += `<a href="${escapeText(safe).replace(/&amp;/g, '&amp;')}" rel="noopener noreferrer nofollow" target="_blank">`;
      }
      stack.push('a');
      continue;
    }
    out += `<${name}>`;
    if (!VOID.has(name)) stack.push(name);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return { html: out, blockedImages, blockedLinks };
}
