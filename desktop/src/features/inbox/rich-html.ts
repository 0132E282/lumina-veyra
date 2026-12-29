// What a rich composer sends: the editor's DOM rebuilt from a short allow-list of formatting tags, plus the plain-text alternative.
const KEEP = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'P']);
const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safeHref = (href: string) => /^(https?:\/\/|mailto:)/i.test(href.trim()) && !/[\s<>"]/.test(href.trim());

function walk(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent ?? '');
  if (!(node instanceof HTMLElement)) return '';
  const inner = Array.from(node.childNodes).map(walk).join('');
  return serializeElement(node, inner);
}

function serializeElement(node: HTMLElement, inner: string): string {
  const tag = node.tagName;
  if (tag === 'BR') return '<br>';
  if (tag === 'DIV') return `<p>${inner || '<br>'}</p>`;
  if (tag === 'A') {
    const href = node.getAttribute('href') ?? '';
    return safeHref(href) ? `<a href="${escapeHtml(href.trim())}">${inner}</a>` : inner;
  }
  return KEEP.has(tag) ? `<${tag.toLowerCase()}>${inner}</${tag.toLowerCase()}>` : inner;
}

export function serializeRich(root: HTMLElement): { html: string; text: string } {
  return {
    html: Array.from(root.childNodes).map(walk).join('').trim(),
    text: root.innerText.replace(/ /g, ' ').trim(),
  };
}

// Inert parsing keeps external images and scripts out of the live editor.
export function cleanRichHtml(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script,style,iframe,object,template').forEach((node) => node.remove());
  return Array.from(template.content.childNodes).map(walk).join('').trim();
}

export function importRichHtml(source: string) {
  const root = document.createElement('div');
  const html = cleanRichHtml(source);
  root.innerHTML = html;
  root.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  root.querySelectorAll('li,p,blockquote').forEach((node) => node.append('\n'));
  return { html, text: root.textContent.trim() };
}
