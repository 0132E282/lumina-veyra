import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { RichTextComposer } from '@/features/inbox/RichTextComposer';
import { importRichHtml } from '@/features/inbox/rich-html';
import { getSignatures, saveSignatures, type Signature } from '@/features/mail/mail-signature';
import { mailCall } from '@/features/mail/mailStore';
import { useState } from 'react';

export function SignatureEditor({
  email,
  name,
  google,
  close,
}: {
  name?: string;
  google: boolean;
  email: string;
  close: () => void;
}) {
  const [book, setBook] = useState(() => getSignatures(email));
  const [id, select] = useState(book.items[0]?.id);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const current = book.items.find((item) => item.id === id);

  function add(value = { text: [name && name !== email ? name : '', email].filter(Boolean).join('\n'), html: '' }) {
    const id = crypto.randomUUID();
    const prefix = value.html ? 'Gmail' : 'Chữ ký';
    setBook((previous) => {
      let count = 1;
      const names = new Set(previous.items.map((item) => item.name.trim().toLowerCase()));
      while (names.has(prefix.toLowerCase() + ' ' + count)) count++;
      const item = { id, name: prefix + ' ' + count, ...value };
      return previous.items.length
        ? { ...previous, items: [...previous.items, item] }
        : { items: [item], newMail: id, replies: id };
    });
    setError('');
    select(id);
  }
  async function importGmail() {
    setLoading(true);
    setError('');
    try {
      const value = importRichHtml(await mailCall<string>('mail_google_signature', { account: email }));
      if (!value.text) {
        setError('Không tìm thấy chữ ký văn bản trong Gmail.');
        return;
      }
      const existing = book.items.find((item) => item.html === value.html);
      if (existing) select(existing.id);
      else add(value);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không đọc được chữ ký Gmail.');
    } finally {
      setLoading(false);
    }
  }
  function edit(patch: Partial<Signature>) {
    setBook({ ...book, items: book.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  }
  function remove() {
    const items = book.items.filter((item) => item.id !== id);
    setBook({
      items,
      newMail: book.newMail === id ? '' : book.newMail,
      replies: book.replies === id ? '' : book.replies,
    });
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
    try {
      saveSignatures(email, book);
      close();
    } catch {
      setError('Không lưu được chữ ký trên thiết bị.');
    }
  }
  return (
    <section
      className="grid min-w-0 gap-3 [&_button:not([data-rich-format])]:min-h-10! [&_button:not([data-rich-format])]:rounded-lg! [&_button:not([data-rich-format])]:px-3.5! [&_button:not([data-rich-format])]:py-0! [&_button:not([data-rich-format])]:text-[15px]!"
      aria-label="Chữ ký thư"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <strong>Chữ ký ({book.items.length})</strong>
        <div className="flex flex-wrap gap-2">
          {google && (
            <button className={ui.btnSecondary} disabled={loading} onClick={importGmail}>
              {loading ? 'Đang lấy…' : 'Lấy từ Gmail'}
            </button>
          )}
          <button className={ui.btnSecondary} disabled={loading} onClick={() => add()}>
            + Thêm chữ ký
          </button>
        </div>
      </div>
      {current && (
        <>
          <div className="grid grid-cols-1 gap-[18px] min-[681px]:grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)]">
            <div className="flex max-h-32.5 flex-col gap-1 overflow-auto min-[681px]:max-h-72.5">
              {book.items.map((item) => (
                <button
                  key={item.id}
                  className="cursor-pointer border-0 bg-[#f7f9fc] text-left text-[#344054]! [overflow-wrap:anywhere] aria-pressed:bg-[#eaf2ff] aria-pressed:font-semibold aria-pressed:text-[#175cd3]! dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)! dark:aria-pressed:bg-(--blue-soft) dark:aria-pressed:text-(--blue)!"
                  aria-pressed={item.id === id}
                  onClick={() => select(item.id)}
                >
                  {item.name || 'Chưa đặt tên'}
                </button>
              ))}
            </div>
            <div className="grid min-w-0 gap-3">
              <div className="flex items-center justify-between gap-3 [&_button]:text-[#b42318]!">
                <input
                  className="h-[42px] w-full min-w-0 rounded-lg border border-(--line) bg-(--surface) p-2.5 leading-normal text-(--ink)"
                  aria-label="Tên chữ ký"
                  maxLength={80}
                  value={current.name}
                  onChange={(event) => edit({ name: event.target.value })}
                />
                <button className={ui.btnSecondary} onClick={remove}>
                  Xóa
                </button>
              </div>
              <RichTextComposer
                key={current.id}
                initial={current}
                editorLabel="Nội dung chữ ký"
                embedded
                variant="signature"
                placeholder="Nhập nội dung chữ ký"
                hint={null}
                disabled={false}
                sending={false}
                canSend={false}
                overLimit={false}
                onChange={edit}
                onSubmit={() => {}}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-[18px] min-[681px]:grid-cols-2 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-sm [&_label]:font-medium">
            {(['newMail', 'replies'] as const).map((kind) => (
              <label key={kind}>
                {kind === 'newMail' ? 'Thư mới' : 'Thư trả lời'}
                <Select value={book[kind]} onChange={(event) => setBook({ ...book, [kind]: event.target.value })}>
                  <option value="">Không dùng chữ ký</option>
                  {book.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
          </div>
        </>
      )}
      {error && (
        <p className="text-[#b42318]" role="alert">
          {error}
        </p>
      )}
      <div className={ui.dialogActions}>
        <button className={ui.btnPrimary} disabled={loading} onClick={save}>
          Lưu trên máy
        </button>
      </div>
    </section>
  );
}
