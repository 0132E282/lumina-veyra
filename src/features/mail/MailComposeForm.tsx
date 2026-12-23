import { useMemo, useRef, useState } from 'react';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { RichTextComposer, type RichComposerHandle, type RichValue } from '@/features/inbox/RichTextComposer';
import { RecipientField } from '@/features/mail/RecipientField';
import { composeMail, useMail, type MailAttachment } from '@/features/mail/mailStore';
import { getSignatures } from '@/features/mail/mail-signature';
import { SignatureEditor } from '@/features/mail/SignatureEditor';
import { cleanRichHtml } from '@/features/inbox/rich-html';
import { Select } from "@/components/Select";
import { useAgentContext } from '@/features/agent/agent-context';

const ADD_ACCOUNT = '__add_account__';
const MAX_FILES = 10;
const MAX_TOTAL = 20 * 1024 * 1024;

type Attached = MailAttachment & { size: number };

const formatSize = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { const r = String(reader.result); resolve(r.slice(r.indexOf(',') + 1)); };
    reader.onerror = () => reject(new Error(`Không đọc được tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

// New mail: sender account, To / Cc / Bcc, subject and a formatted body.
export function MailComposeForm({ accountId, onDone, onCancel, onAddAccount }: { accountId: string | null; onDone: () => void; onCancel: () => void; onAddAccount?: () => void }) {
  const { accounts } = useMail();
  const [from, setFrom] = useState(() => accountId ?? accounts[0]?.email ?? '');
  const [signatureVersion, setSignatureVersion] = useState(0);
  const [editingSignature, setEditingSignature] = useState(false);
  const signatures = useMemo(() => getSignatures(from), [from, signatureVersion]);
  const [signatureId, setSignatureId] = useState<string>();
  const activeSignature = signatures.items.find((item) => item.id === (signatureId ?? signatures.newMail));
  // The preview is display only: the signature is appended once, by composeMail, when sending.
  const activeSignatureHtml = useMemo(() => typeof activeSignature?.html === 'string' ? cleanRichHtml(activeSignature.html) : '', [activeSignature]);
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState<RichValue>({ html: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editor = useRef<RichComposerHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<Attached[]>([]);
  const [reading, setReading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const filesRef = useRef<Attached[]>([]);
  const readingSize = useRef(0);
  const readingCount = useRef(0);

  // Agent chỉ nhận tài khoản gửi (email), Đến, Cc, tiêu đề và nội dung đang soạn; không gửi Bcc, chữ ký, tệp hay credential.
  // Các action chỉ chạy khi người dùng bấm nút trên câu trả lời của agent.
  useAgentContext({
    id: `mail-compose:${from}`, title: 'Thư mới', scope: 'inbox', priority: 2,
    quickPrompts: ['Viết lại lịch sự hơn', 'Dịch sang tiếng Anh', 'Rút gọn', 'Gợi ý tiêu đề'],
    summary: () => [`Đang soạn thư mới.`, `Gửi từ: ${from || '(chưa chọn)'}`, `Đến: ${to.join(', ') || '(trống)'}`, cc.length ? `Cc: ${cc.join(', ')}` : '', `Tiêu đề: ${subject || '(trống)'}`, `Nội dung đang soạn:\n${body.text.trim() || '(trống)'}`].filter(Boolean).join('\n'),
    actions: busy ? [] : [
      { label: 'Chèn vào thư', run: (text) => { editor.current?.insert(text); editor.current?.focus(); } },
      { label: 'Thay nội dung', run: (text) => { editor.current?.clear(); editor.current?.insert(text); editor.current?.focus(); } },
      { label: 'Dùng làm tiêu đề', run: (text) => setSubject(text.replace(/\s+/g, ' ').replace(/^["“]|["”]$/g, '').slice(0, 300)) },
    ],
  });

  async function addFiles(list: File[]) {
    if (!list.length || busy) return;
    const problems: string[] = [];
    const accepted: File[] = [];
    let count = filesRef.current.length + readingCount.current;
    let total = filesRef.current.reduce((n, f) => n + f.size, 0) + readingSize.current;
    const names = new Set([...filesRef.current.map((f) => `${f.name}:${f.size}`), ...[] as string[]]);
    for (const file of list) {
      const key = `${file.name}:${file.size}`;
      if (names.has(key)) { problems.push(`"${file.name}" đã được đính kèm.`); continue; }
      if (count >= MAX_FILES) { problems.push(`Tối đa ${MAX_FILES} tệp mỗi thư.`); break; }
      if (total + file.size > MAX_TOTAL) { problems.push(`"${file.name}" làm tổng dung lượng vượt ${formatSize(MAX_TOTAL)}.`); continue; }
      names.add(key); count++; total += file.size; accepted.push(file);
    }
    setError([...new Set(problems)].join(' '));
    if (!accepted.length) return;
    const size = accepted.reduce((n, f) => n + f.size, 0);
    readingSize.current += size; readingCount.current += accepted.length; setReading((n) => n + accepted.length);
    try {
      const read = await Promise.all(accepted.map(async (file) => ({ name: file.name, mime: file.type || 'application/octet-stream', size: file.size, data: await readBase64(file) })));
      filesRef.current = [...filesRef.current, ...read]; setFiles(filesRef.current);
    } catch (e) { setError(e instanceof Error ? e.message : 'Không đọc được tệp.'); }
    finally { readingSize.current -= size; readingCount.current -= accepted.length; setReading((n) => n - accepted.length); }
  }
  function removeFile(index: number) { filesRef.current = filesRef.current.filter((_, i) => i !== index); setFiles(filesRef.current); setError(''); }
  const hasFiles = (event: { dataTransfer?: DataTransfer | null }) => Array.from(event.dataTransfer?.types ?? []).includes('Files');

  async function send() {
    if (!from) { setError('Chưa có tài khoản mail để gửi.'); return; }
    if (!to.length) { setError('Nhập ít nhất một người nhận.'); return; }
    if (!body.text.trim()) { setError('Nội dung thư trống.'); return; }
    if (reading) { setError('Đang đọc tệp đính kèm, vui lòng chờ.'); return; }
    setBusy(true); setError('');
    try { await composeMail({ signatureId, account: from, to, cc, bcc, subject, text: body.text, html: body.html, attachments: files.map(({ name, mime, data }) => ({ name, mime, data })) }); filesRef.current = []; setFiles([]); onDone(); }
    catch (e) { setError(typeof e === 'string' && e ? e : e instanceof Error && e.message ? e.message : 'Không gửi được thư.'); setBusy(false); }
  }
  const attachDisabled = busy || files.length + reading >= MAX_FILES;
  return <>
  <form className={`key-form mail-compose-form${dragging ? ' is-dragging' : ''}`}
    onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(false); void addFiles(Array.from(event.dataTransfer.files)); } }}
    onPaste={(event) => { const pasted = Array.from(event.clipboardData.files); if (pasted.length) { event.preventDefault(); void addFiles(pasted); } }}
    onSubmit={(event) => { event.preventDefault(); void send(); }}>
    <div className="recipient-field"><label htmlFor="compose-from">Gửi từ</label>
      <Select id="compose-from" value={from} disabled={busy} onChange={(event) => { if (event.target.value === ADD_ACCOUNT) onAddAccount?.(); else { setFrom(event.target.value); setSignatureId(undefined); } }}>
        {accounts.map((a) => <option key={a.email} value={a.email}>{a.name && a.name !== a.email ? `${a.name} <${a.email}>` : a.email}</option>)}
        {onAddAccount && <option value={ADD_ACCOUNT}>+ Thêm tài khoản…</option>}
      </Select></div>
    <div className="compose-to-row">
      <RecipientField id="compose-to" label="Đến" value={to} onChange={setTo} disabled={busy} />
      <span className="compose-cc-toggles">{!showCc && <button type="button" onClick={() => setShowCc(true)}>Cc</button>}{!showBcc && <button type="button" onClick={() => setShowBcc(true)}>Bcc</button>}</span>
    </div>
    {showCc && <RecipientField id="compose-cc" label="Cc" value={cc} onChange={setCc} disabled={busy} />}
    {showBcc && <RecipientField id="compose-bcc" label="Bcc" value={bcc} onChange={setBcc} disabled={busy} />}
    <div className="recipient-field compose-subject"><label htmlFor="compose-subject">Tiêu đề</label><input id="compose-subject" value={subject} maxLength={300} disabled={busy} autoComplete="off" onChange={(event) => setSubject(event.target.value)} /></div>
    <RichTextComposer ref={editor} embedded placeholder="Soạn thư…" hint={null} disabled={busy} canSend={false} sending={busy} overLimit={false}
      onChange={setBody} onSubmit={() => {}}
      toolbar={<ChatInputTools disabled={busy} attachDisabled={attachDisabled} attachTitle={attachDisabled && !busy ? `Tối đa ${MAX_FILES} tệp` : 'Đính kèm tệp (tối đa 20 MB)'} onInsert={(text) => editor.current?.insert(text)} onAttach={() => fileInput.current?.click()} />} />
    <input ref={fileInput} type="file" multiple hidden onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ''; void addFiles(picked); }} />
    {(files.length > 0 || reading > 0) && <ul className="mail-attachments" aria-label="Tệp đính kèm">
      {files.map((f, i) => <li key={`${f.name}:${f.size}:${i}`} className="mail-attachment-chip"><span title={f.name}>{f.name}</span><small>{formatSize(f.size)}</small><button type="button" aria-label={`Bỏ ${f.name}`} disabled={busy} onClick={() => removeFile(i)}>×</button></li>)}
      {reading > 0 && <li className="mail-attachment-chip is-reading">Đang đọc {reading} tệp…</li>}
    </ul>}
    <div className="mail-signature-block">
      {signatures.items.length > 0
        ? <>
            <div className="mail-signature-head"><span aria-hidden="true">--</span>
              <Select id="compose-signature" aria-label="Chữ ký" disabled={busy} value={signatureId ?? signatures.newMail} onChange={e => setSignatureId(e.target.value)}>
                <option value="">Không dùng chữ ký</option>
                {signatures.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select></div>
            {activeSignature && (activeSignatureHtml
              ? <div className="mail-signature-preview" aria-label="Xem trước chữ ký" dangerouslySetInnerHTML={{ __html: activeSignatureHtml }} />
              : <div className="mail-signature-preview is-plain" aria-label="Xem trước chữ ký">{activeSignature.text}</div>)}
          </>
        : <div className="mail-signature-empty"><span>Chưa có chữ ký cho {from || 'tài khoản này'}.</span><button type="button" className="chat-secondary-button" disabled={busy || !from} onClick={() => setEditingSignature(true)}>Thêm chữ ký</button></div>}
    </div>
    {error && <p role="alert" className="conversation-chat-dialog-error">{error}</p>}
    <div className="mail-compose-actions"><button type="submit" className="button button-primary" disabled={busy || reading > 0}>{busy ? 'Đang gửi…' : reading ? 'Đang đọc tệp…' : 'Gửi'}</button>{busy && <span className="mail-compose-status" role="status">Đang gửi thư{files.length ? ` kèm ${files.length} tệp` : ''}…</span>}<button type="button" className="chat-secondary-button compose-discard" disabled={busy} onClick={onCancel}>Hủy thư</button></div>
  </form>
  {editingSignature && <div className="mail-compose-signature-panel">
    <SignatureEditor key={from} email={from} name={accounts.find((a) => a.email === from)?.name} google={(accounts.find((a) => a.email === from) as { provider?: string } | undefined)?.provider === 'google'} close={() => { setEditingSignature(false); setSignatureVersion((v) => v + 1); }} />
    <button type="button" className="chat-secondary-button" onClick={() => setEditingSignature(false)}>Đóng</button>
  </div>}
  </>;
}
