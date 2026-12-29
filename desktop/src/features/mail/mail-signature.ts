import { cleanRichHtml } from '../inbox/rich-html.ts';
export type Signature = { id: string; name: string; text: string; html?: string };
export type SignatureBook = { items: Signature[]; newMail: string; replies: string };
const KEY = 'mail-signatures';

function readAll() {
  const data = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function validBook(book: SignatureBook): SignatureBook {
  const items = book.items.filter(
    (signature: Signature) =>
      typeof signature?.id === 'string' && typeof signature.name === 'string' && typeof signature.text === 'string',
  );
  const ids = new Set(items.map((signature: Signature) => signature.id));
  return {
    items,
    newMail: ids.has(book.newMail) ? book.newMail : '',
    replies: ids.has(book.replies) ? book.replies : '',
  };
}

export function getSignatures(account: string): SignatureBook {
  const empty = { items: [], newMail: '', replies: '' };
  try {
    const saved = readAll()[account.toLowerCase()];
    if (!saved) return empty;
    if (Array.isArray(saved.items)) {
      return validBook(saved);
    }
    // Read the previous single signature until the user saves the new list.
    if (typeof saved.text !== 'string' || !saved.text) return empty;
    return {
      items: [{ id: 'legacy', name: 'Chữ ký 1', text: saved.text.slice(0, 2000) }],
      newMail: saved.newMail === false ? '' : 'legacy',
      replies: saved.replies === false ? '' : 'legacy',
    };
  } catch {
    return empty;
  }
}

export function saveSignatures(account: string, book: SignatureBook) {
  const all = readAll();
  all[account.toLowerCase()] = book;
  localStorage.setItem(KEY, JSON.stringify(all));
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function withSignature(
  account: string,
  kind: 'newMail' | 'replies',
  text: string,
  html?: string | null,
  override?: string,
) {
  const book = getSignatures(account);
  const item = book.items.find((item) => item.id === (override ?? book[kind]));
  const sig = item?.text.trim();
  const formatted = typeof item?.html === 'string' && cleanRichHtml(item.html);
  if (!sig) return { text, html };
  return {
    text: `${text}\n\n${sig}`,
    html: `${html ?? escapeHtml(text).replace(/\n/g, '<br>')}<p><br></p><div>${formatted || escapeHtml(sig).replace(/\n/g, '<br>')}</div>`,
  };
}
