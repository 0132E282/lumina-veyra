import { invoke } from '@tauri-apps/api/core';
import { RichTextComposer } from '@/features/inbox/RichTextComposer';
import { importRichHtml } from '@/features/inbox/rich-html';
import { useState } from 'react';
import { getSignatures, saveSignatures, type Signature } from '@/features/mail/mail-signature';
import { Select } from "@/components/Select";

export function SignatureEditor({ email, name, google, close }: { name?: string; google: boolean; email: string; close: () => void }) {
  const [book, setBook] = useState(() => getSignatures(email));
  const [id, select] = useState(book.items[0]?.id);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const current = book.items.find(item => item.id === id);

  function add(value = { text: [name && name !== email ? name : '', email].filter(Boolean).join('\n'), html: '' }) {
    const id = crypto.randomUUID();
    const prefix = value.html ? 'Gmail' : 'Chữ ký';
    setBook(previous => {
      let n = 1;
      const names = new Set(previous.items.map(item => item.name.trim().toLowerCase()));
      while (names.has(prefix.toLowerCase() + ' ' + n)) n++;
      const item = { id, name: prefix + ' ' + n, ...value };
      return previous.items.length ? { ...previous, items: [...previous.items, item] } : { items: [item], newMail: id, replies: id };
    });
    setError('');
    select(id);
  }
  async function importGmail() {
    setLoading(true);
    setError('');
    try {
      const value = importRichHtml(await invoke<string>('mail_google_signature', { account: email }));
      if (!value.text) { setError('Không tìm thấy chữ ký văn bản trong Gmail.'); return; }
      const existing = book.items.find(item => item.html === value.html);
      if (existing) select(existing.id);
      else add(value);
    } catch (e) { setError(typeof e === 'string' ? e : 'Không đọc được chữ ký Gmail.'); }
    finally { setLoading(false); }
  }
  function edit(patch: Partial<Signature>) {
    setBook({ ...book, items: book.items.map(item => item.id === id ? { ...item, ...patch } : item) });
  }
  function remove() {
    const items = book.items.filter(item => item.id !== id);
    setBook({ items, newMail: book.newMail === id ? '' : book.newMail, replies: book.replies === id ? '' : book.replies });
    select(items[0]?.id);
  }
  function save() {
    const names = new Set<string>();
    for (const item of book.items) {
      const name = item.name.trim().toLowerCase();
      if (!name || names.has(name)) {
        select(item.id);
        setError(name ? 'Tên chữ ký bị trùng.' : 'Nhập tên chữ ký.');
        return;
      }
      names.add(name);
    }
    try { saveSignatures(email, book); close(); }
    catch { setError('Không lưu được chữ ký trên thiết bị.'); }
  }
  return <section className="mail-signature-settings" aria-label="Chữ ký thư">
    <div className="signature-bar"><strong>Chữ ký ({book.items.length})</strong>
      <div className="signature-actions">
        {google && <button className="chat-secondary-button" disabled={loading} onClick={importGmail}>{loading ? 'Đang lấy…' : 'Lấy từ Gmail'}</button>}
        <button className="chat-secondary-button" disabled={loading} onClick={() => add()}>+ Thêm chữ ký</button>
      </div></div>
    {current && <>
      <div className="signature-workspace">
        <div className="signature-list">{book.items.map(item =>
          <button key={item.id} aria-pressed={item.id === id} onClick={() => select(item.id)}>{item.name || 'Chưa đặt tên'}</button>)}</div>
        <div className="signature-fields">
          <div className="signature-bar">
            <input aria-label="Tên chữ ký" maxLength={80} value={current.name} onChange={e => edit({ name: e.target.value })} />
            <button className="chat-secondary-button" onClick={remove}>Xóa</button>
          </div>
          <RichTextComposer key={current.id} initial={current} editorLabel="Nội dung chữ ký" embedded
            placeholder="Nhập nội dung chữ ký" hint={null} disabled={false} sending={false} canSend={false}
            overLimit={false} onChange={edit} onSubmit={() => {}} />
        </div>
      </div>
      <div className="signature-defaults">{(['newMail', 'replies'] as const).map(kind =>
        <label key={kind}>{kind === 'newMail' ? 'Thư mới' : 'Thư trả lời'}
          <Select value={book[kind]} onChange={e => setBook({ ...book, [kind]: e.target.value })}>
            <option value="">Không dùng chữ ký</option>
            {book.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </label>)}</div>
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="key-dialog-actions"><button className="button button-primary" disabled={loading} onClick={save}>Lưu trên máy</button></div>
  </section>;
}
