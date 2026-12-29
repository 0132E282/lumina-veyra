// Full-fidelity (but allow-list based) rendering of received email HTML.
// The output is NOT inserted into the app DOM: it is a standalone document for a sandboxed, script-less iframe
// (srcdoc). Defence in depth: (1) this sanitizer rebuilds markup from known tags/attributes, (2) the document
// carries a CSP that forbids scripts/forms/objects/frames/network except opt-in https images, (3) the iframe
// sandbox has no allow-scripts, no popups, no forms, no top navigation.

const TAGS = new Set([
  'a',
  'b',
  'i',
  'u',
  's',
  'em',
  'strong',
  'strike',
  'small',
  'big',
  'sub',
  'sup',
  'mark',
  'abbr',
  'cite',
  'q',
  'address',
  'font',
  'p',
  'br',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'blockquote',
  'pre',
  'code',
  'hr',
  'div',
  'span',
  'center',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'colgroup',
  'col',
  'section',
  'article',
  'header',
  'footer',
  'figure',
  'figcaption',
  'main',
  'nav',
  'aside',
]);
const VOID = new Set(['br', 'hr', 'img', 'col']);
// Tag AND its content are dropped (everything else unrecognized is dropped but its text is kept).
const DROP_CONTENT = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'template',
  'svg',
  'math',
  'noscript',
  'title',
  'textarea',
  'select',
  'option',
  'audio',
  'video',
  'canvas',
  'xmp',
  'noembed',
  'noframes',
]);
const GLOBAL_ATTRS = new Set([
  'style',
  'class',
  'align',
  'valign',
  'width',
  'height',
  'bgcolor',
  'color',
  'dir',
  'lang',
  'title',
  'border',
  'cellpadding',
  'cellspacing',
  'colspan',
  'rowspan',
  'nowrap',
  'face',
  'size',
  'role',
]);
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:']);
const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const STRIP_CHARS = new RegExp('[\\u0000-\\u0020\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\ufeff]', 'g');

export interface MailDocument {
  /** Sanitized markup (body content + <style> blocks). */
  html: string;
  /** Remote http(s) images or CSS images that were removed because remote content is not allowed yet. */
  remoteImages: number;
  /** Tracking pixels (<= 2px) that were removed. */
  trackingPixels: number;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,6}));?/gi,
    (all, hex?: string, dec?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()] ?? all;
      const code = hex ? parseInt(hex, 16) : parseInt(dec ?? '', 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    },
  );
}
export function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:[a-zA-Z]{2,8}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** http(s)/mailto only; anything else (javascript:, data:, file:, cid:, relative) is rejected. Returns the cleaned URL. */
export function safeExternalUrl(raw: string): string | null {
  const value = decodeEntities(raw).replace(STRIP_CHARS, '');
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(value);
  if (!match || !SAFE_SCHEMES.has(match[1]!.toLowerCase()) || value.length > 2048) return null;
  if (match[1]!.toLowerCase() !== 'mailto:' && !/^https?:\/\/[^/?#\s]+/i.test(value)) return null;
  return value;
}

type Counters = { remote: number };

// CSS: backslash escapes and markup are removed, then risky constructs dropped. url() may only point to inline raster
// images or http(s) (the latter is blocked by CSP until the user allows remote images).
export function sanitizeCss(css: string, counters: Counters, allowRemote: boolean): string {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[\\<>]/g, '');
  return flat
    .replace(/@import[^;{]*;?/gi, '')
    .replace(/@(?:charset|namespace|font-face|page)[^;{]*(?:\{[^}]*\})?;?/gi, '')
    .replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (_all, _q: string, target: string) => {
      const value = decodeEntities(target).replace(STRIP_CHARS, '');
      if (IMAGE_DATA.test(value)) return `url("${value}")`;
      if (/^https:\/\//i.test(value) && !/["')(]/.test(value)) {
        counters.remote++;
        return allowRemote ? `url("${value}")` : 'none';
      }
      return 'none';
    })
    .replace(/expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:/gi, 'x-blocked');
}

function sanitizeStyleAttr(value: string, counters: Counters, allowRemote: boolean): string {
  return sanitizeCss(decodeEntities(value), counters, allowRemote).replace(/"/g, "'").trim();
}

function parseAttrs(source: string): Array<[string, string]> {
  const list: Array<[string, string]> = [];
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)))
    list.push([match[1]!.toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? '')]);
  return list;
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

function isPixel(attrs: Array<[string, string]>): boolean {
  const num = (name: string) => {
    const value = attrs.find(([key]) => key === name)?.[1];
    return value == null ? null : parseFloat(value);
  };
  const width = num('width'),
    height = num('height');
  return (width !== null && width <= 2) || (height !== null && height <= 2);
}

type MailParseState = {
  html: string;
  index: number;
  stack: string[];
  remote: number;
  trackingPixels: number;
  allowRemote: boolean;
};

function closeTags(state: MailParseState, keep: number) {
  while (state.stack.length > keep) state.html += `</${state.stack.pop()}>`;
}

function imageSource(attrs: Array<[string, string]>, state: MailParseState): string | null {
  const src = safeImageSrc(attrs.find(([key]) => key === 'src')?.[1] ?? '');
  if (!src) return null;
  if (src.remote) {
    state.remote++;
    if (!state.allowRemote) {
      if (isPixel(attrs)) state.trackingPixels++;
      return null;
    }
  }
  return ` src="${escapeAttr(src.url)}"`;
}

function attributeHtml(key: string, value: string, raw: string, state: MailParseState) {
  if (key === 'style') {
    const text = sanitizeStyleAttr(value, state, state.allowRemote);
    return text ? ` style="${escapeAttr(text)}"` : '';
  }
  if (key === 'alt' && raw === 'img') return ` alt="${escapeAttr(value.slice(0, 300))}"`;
  if (key === 'href' && raw === 'a') {
    const safe = safeExternalUrl(value);
    return safe ? ` href="${escapeAttr(safe)}" target="_blank" rel="noopener noreferrer nofollow"` : '';
  }
  return globalAttributeHtml(key, value, raw);
}

function globalAttributeHtml(key: string, value: string, raw: string) {
  if (!GLOBAL_ATTRS.has(key)) return '';
  if (key === 'class')
    return raw === 'body' ? '' : ` class="${escapeAttr(value.replace(/[^\w\s-]/g, '').slice(0, 200))}"`;
  return ` ${key}="${escapeAttr(value.replace(/[^\w\s#%.,()-]/g, '').slice(0, 120))}"`;
}

function appendTag(raw: string, source: string, closing: boolean, state: MailParseState) {
  const name = raw === 'body' ? 'div' : raw;
  if (!TAGS.has(name)) return;
  if (closing) {
    const index = state.stack.lastIndexOf(name);
    if (index >= 0) closeTags(state, index);
    return;
  }
  appendOpeningTag(name, raw, source, state);
}

function appendOpeningTag(name: string, raw: string, source: string, state: MailParseState) {
  const attrs = parseAttrs(source);
  const image = name === 'img' ? imageSource(attrs, state) : '';
  if (image === null) return;
  const bodyClass = raw === 'body' ? ' class="lm-body"' : '';
  const html = attrs.map(([key, value]) => attributeHtml(key, value, raw, state)).join('');
  state.html += `<${name}${bodyClass}${image}${html}>`;
  if (!VOID.has(name)) state.stack.push(name);
}

function consumeRawContent(input: string, name: string, state: MailParseState) {
  const found = new RegExp(`</${name}\\s*>`, 'i').exec(input.slice(state.index));
  const end = found ? state.index + found.index : input.length;
  if (name === 'style') {
    const css = sanitizeCss(input.slice(state.index, end), state, state.allowRemote);
    if (css.trim()) state.html += `<style>${css}</style>`;
  }
  state.index = end + (found?.[0].length ?? 0);
}

const SKIP_VOID = new Set(['embed', 'frame', 'source', 'track']);

function consumeTag(input: string, start: number, match: RegExpExecArray, state: MailParseState) {
  const contentStart = start + match[0].length;
  const end = readTagEnd(input, contentStart);
  if (end < 0) {
    state.index = input.length;
    return;
  }
  const raw = match[2]!.toLowerCase();
  const closing = match[1] === '/';
  state.index = end + 1;
  if (SKIP_VOID.has(raw)) return;
  if (!closing && (raw === 'style' || DROP_CONTENT.has(raw))) return consumeRawContent(input, raw, state);
  appendTag(raw, input.slice(contentStart, end), closing, state);
}

function afterDelimiter(input: string, from: number, delimiter: string) {
  const end = input.indexOf(delimiter, from);
  return end === -1 ? input.length : end + delimiter.length;
}

function consumeMarkup(input: string, lt: number, state: MailParseState) {
  if (input.startsWith('<!--', lt)) {
    state.index = afterDelimiter(input, lt + 4, '-->');
    return;
  }
  const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(input.slice(lt, lt + 60));
  if (match) return consumeTag(input, lt, match, state);
  if (input[lt + 1] === '!' || input[lt + 1] === '?') {
    state.index = afterDelimiter(input, lt, '>');
    return;
  }
  state.html += '&lt;';
  state.index = lt + 1;
}

export function sanitizeMailHtml(input: string, opts: { allowRemoteImages?: boolean } = {}): MailDocument {
  const state: MailParseState = {
    html: '',
    stack: [],
    index: 0,
    remote: 0,
    trackingPixels: 0,
    allowRemote: !!opts.allowRemoteImages,
  };
  while (state.index < input.length) {
    const lt = input.indexOf('<', state.index);
    if (lt < 0) {
      state.html += escapeText(input.slice(state.index));
      break;
    }
    state.html += escapeText(input.slice(state.index, lt));
    consumeMarkup(input, lt, state);
  }
  closeTags(state, 0);
  return { html: state.html, remoteImages: state.remote, trackingPixels: state.trackingPixels };
}

function safeImageSrc(raw: string): { url: string; remote: boolean } | null {
  const value = raw.replace(STRIP_CHARS, '');
  if (IMAGE_DATA.test(value)) return { url: value, remote: false };
  // Only https images are ever loaded (http would be mixed content and is rejected by the CSP as well).
  if (/^https:\/\/[^/?#\s]+/i.test(value) && value.length <= 2048) return { url: value, remote: true };
  if (/^http:\/\/[^/?#\s]+/i.test(value) && value.length <= 2048)
    return { url: 'https://' + value.slice(7), remote: true };
  return null; // cid: that was not embedded, relative, javascript:, file:, ...
}

export function mailCsp(allowRemoteImages: boolean): string {
  return `default-src 'none'; img-src data:${allowRemoteImages ? ' https:' : ''}; style-src 'unsafe-inline'; script-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; font-src 'none'; media-src 'none'; connect-src 'none'`;
}

/** Complete srcdoc: CSP first, light colour scheme (mail keeps its own colours on white even in the dark theme). */
export function buildMailSrcdoc(html: string, allowRemoteImages: boolean): string {
  const csp = mailCsp(allowRemoteImages).replace(/"/g, '&quot;');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="color-scheme" content="light"><meta name="referrer" content="no-referrer"><base target="_blank"><style>html{overflow:hidden}html,body{margin:0;padding:0;background:#fff;color:#202124}.lm-root{transform-origin:0 0}body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:break-word;word-break:normal}.lm-body{margin:0}img{max-width:100%;height:auto;border:0}a{color:#1a0dab}table{border-collapse:collapse}</style></head><body><div class="lm-root">${html}</div></body></html>`;
}
