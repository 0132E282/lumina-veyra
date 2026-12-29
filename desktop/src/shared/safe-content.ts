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

interface HtmlState extends SanitizeResult {
  stack: string[];
}

function closeTags(state: HtmlState, depth: number) {
  while (state.stack.length > depth) state.html += `</${state.stack.pop()}>`;
}

function appendAnchor(state: HtmlState, source: string) {
  const href = attr(source, 'href');
  const safe = href === null ? null : safeHref(href);
  if (safe === null) {
    if (href !== null) state.blockedLinks++;
    state.html += '<a>';
  } else {
    state.html += `<a href="${escapeText(safe).replace(/&amp;/g, '&amp;')}" rel="noopener noreferrer nofollow" target="_blank">`;
  }
}

function appendTag(state: HtmlState, name: string, closing: boolean, source: string) {
  if (name === 'img') {
    if (!closing) state.blockedImages++;
    return;
  }
  if (!ALLOWED.has(name)) return;
  if (closing) {
    const depth = state.stack.lastIndexOf(name);
    if (depth >= 0) closeTags(state, depth);
    return;
  }
  appendOpenTag(state, name, source);
}

function appendOpenTag(state: HtmlState, name: string, source: string) {
  if (name === 'a') appendAnchor(state, source);
  else state.html += `<${name}>`;
  if (!VOID.has(name)) state.stack.push(name);
}

function skipUnknownTag(input: string, lt: number, state: HtmlState) {
  if (input[lt + 1] === '!' || input[lt + 1] === '?') {
    const gt = input.indexOf('>', lt);
    return gt < 0 ? input.length : gt + 1;
  }
  state.html += '&lt;';
  return lt + 1;
}

function afterDroppedContent(input: string, start: number, name: string) {
  const closeRe = new RegExp(`</${name}\\s*>`, 'i');
  const found = closeRe.exec(input.slice(start));
  return found ? start + found.index + found[0].length : input.length;
}

function readEmailTag(input: string, lt: number, state: HtmlState): number {
  if (input.startsWith('<!--', lt)) {
    const end = input.indexOf('-->', lt + 4);
    return end < 0 ? input.length : end + 3;
  }
  const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(input.slice(lt, lt + 40));
  if (!match) return skipUnknownTag(input, lt, state);
  const closing = match[1] === '/';
  const name = match[2]!.toLowerCase();
  const start = lt + match[0].length;
  const end = readTagEnd(input, start);
  if (end < 0) return input.length;
  if (!closing && DROP_CONTENT.has(name)) return afterDroppedContent(input, end + 1, name);
  appendTag(state, name, closing, input.slice(start, end));
  return end + 1;
}

export function sanitizeEmailHtml(input: string): SanitizeResult {
  const state: HtmlState = { html: '', blockedLinks: 0, blockedImages: 0, stack: [] };
  let index = 0;
  while (index < input.length) {
    const lt = input.indexOf('<', index);
    if (lt < 0) {
      state.html += escapeText(input.slice(index));
      break;
    }
    state.html += escapeText(input.slice(index, lt));
    index = readEmailTag(input, lt, state);
  }
  closeTags(state, 0);
  const { html, blockedImages, blockedLinks } = state;
  return { html, blockedImages, blockedLinks };
}
