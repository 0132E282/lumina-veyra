import { useFileSendStatus } from '@/features/inbox/FileSendStatus';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { useAgentContext } from '@/features/agent/agent-context';
import { ChatInputTools } from '@/features/inbox/ChatInputTools';
import { cleanRichHtml } from '@/features/inbox/rich-html';
import { RichTextComposer, type RichComposerHandle, type RichValue } from '@/features/inbox/RichTextComposer';
import { getSignatures } from '@/features/mail/mail-signature';
import { composeMail, useMail, type MailAttachment } from '@/features/mail/mailStore';
import { RecipientField, recipientField } from '@/features/mail/RecipientField';
import { SignatureEditor } from '@/features/mail/SignatureEditor';
import { useMemo, useRef, useState } from 'react';

const ADD_ACCOUNT = '__add_account__';
const MAX_FILES = 10;
const MAX_TOTAL = 20 * 1024 * 1024;

type Attached = MailAttachment & { size: number };

const formatSize = (count: number) =>
  count < 1024
    ? `${count} B`
    : count < 1024 * 1024
      ? `${Math.round(count / 1024)} KB`
      : `${(count / 1024 / 1024).toFixed(1)} MB`;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const row = String(reader.result);
      resolve(row.slice(row.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error(`Không đọc được tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

// New mail: sender account, To / Cc / Bcc, subject and a formatted body.
// Chip tệp đính kèm; màu chữ thêm ở nơi dùng.
const chip =
  'inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#e4e7ec] bg-white px-2.5 py-1.5 text-[13px] dark:border-white/16 dark:bg-white/6 [&>small]:flex-none [&>small]:whitespace-nowrap [&>small]:text-[#667085] [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap';

export function MailComposeForm({
  accountId,
  onDone,
  onCancel,
  onAddAccount,
}: {
  accountId: string | null;
  onDone: () => void;
  onCancel: () => void;
  onAddAccount?: () => void;
}) {
  const { accounts } = useMail();
  const [from, setFrom] = useState(() => accountId ?? accounts[0]?.email ?? '');
  const [signatureVersion, setSignatureVersion] = useState(0);
  const [editingSignature, setEditingSignature] = useState(false);
  const signatures = useMemo(() => getSignatures(from), [from, signatureVersion]);
  const [signatureId, setSignatureId] = useState<string | null>(null);
  const activeSignature = signatures.items.find((item) => item.id === (signatureId ?? signatures.newMail));
  // The preview is display only: the signature is appended once, by composeMail, when sending.
  const activeSignatureHtml = useMemo(
    () => (typeof activeSignature?.html === 'string' ? cleanRichHtml(activeSignature.html) : ''),
    [activeSignature],
  );
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState<RichValue>({ html: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileStatus = useFileSendStatus();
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
    id: `mail-compose:${from}`,
    title: 'Thư mới',
    scope: 'inbox',
    priority: 2,
    quickPrompts: ['Viết lại lịch sự hơn', 'Dịch sang tiếng Anh', 'Rút gọn', 'Gợi ý tiêu đề'],
    summary: () =>
      [
        `Đang soạn thư mới.`,
        `Gửi từ: ${from || '(chưa chọn)'}`,
        `Đến: ${to.join(', ') || '(trống)'}`,
        cc.length ? `Cc: ${cc.join(', ')}` : '',
        `Tiêu đề: ${subject || '(trống)'}`,
        `Nội dung đang soạn:\n${body.text.trim() || '(trống)'}`,
      ]
        .filter(Boolean)
        .join('\n'),
    actions: busy
      ? []
      : [
          {
            label: 'Chèn vào thư',
            run: (text) => {
              editor.current?.insert(text);
              editor.current?.focus();
            },
          },
          {
            label: 'Thay nội dung',
            run: (text) => {
              editor.current?.clear();
              editor.current?.insert(text);
              editor.current?.focus();
            },
          },
          {
            label: 'Dùng làm tiêu đề',
            run: (text) =>
              setSubject(
                text
                  .replace(/\s+/g, ' ')
                  .replace(/^["“]|["”]$/g, '')
                  .slice(0, 300),
              ),
          },
        ],
  });

  function checkAttachments(list: File[]) {
    const problems: string[] = [];
    const accepted: File[] = [];
    let count = filesRef.current.length + readingCount.current;
    let total = filesRef.current.reduce((count, attached) => count + attached.size, 0) + readingSize.current;
    const names = new Set(filesRef.current.map((attached) => `${attached.name}:${attached.size}`));
    for (const file of list) {
      const key = `${file.name}:${file.size}`;
      if (names.has(key)) {
        problems.push(`"${file.name}" đã được đính kèm.`);
        continue;
      }
      if (count >= MAX_FILES) {
        problems.push(`Tối đa ${MAX_FILES} tệp mỗi thư.`);
        break;
      }
      if (total + file.size > MAX_TOTAL) {
        problems.push(`"${file.name}" làm tổng dung lượng vượt ${formatSize(MAX_TOTAL)}.`);
        continue;
      }
      names.add(key);
      count++;
      total += file.size;
      accepted.push(file);
    }
    return { problems, accepted };
  }

  async function addFiles(list: File[]) {
    if (!list.length || busy) return;
    const { problems, accepted } = checkAttachments(list);
    setError([...new Set(problems)].join(' '));
    if (!accepted.length) return;
    const size = accepted.reduce((count, file) => count + file.size, 0);
    readingSize.current += size;
    readingCount.current += accepted.length;
    setReading((count) => count + accepted.length);
    try {
      const read = await Promise.all(
        accepted.map(async (file) => ({
          name: file.name,
          mime: file.type || 'application/octet-stream',
          size: file.size,
          data: await readBase64(file),
        })),
      );
      filesRef.current = [...filesRef.current, ...read];
      setFiles(filesRef.current);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không đọc được tệp.');
    } finally {
      readingSize.current -= size;
      readingCount.current -= accepted.length;
      setReading((count) => count - accepted.length);
    }
  }
  function removeFile(index: number) {
    filesRef.current = filesRef.current.filter((_file, position) => position !== index);
    setFiles(filesRef.current);
    setError('');
  }
  const hasFiles = (event: { dataTransfer?: DataTransfer | null }) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  function sendProblem() {
    if (!from) return 'Chưa có tài khoản mail để gửi.';
    if (!to.length) return 'Nhập ít nhất một người nhận.';
    if (!body.text.trim()) return 'Nội dung thư trống.';
    if (reading) return 'Đang đọc tệp đính kèm, vui lòng chờ.';
    return '';
  }

  function trackFileSends() {
    return files.map(({ name, data }) => fileStatus.track(from, { name, size: Math.floor((data.length * 3) / 4) }));
  }

  async function send() {
    const problem = sendProblem();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    const finished = trackFileSends();
    try {
      await composeMail({
        ...(signatureId !== null && { signatureId }),
        account: from,
        to,
        cc,
        bcc,
        subject,
        text: body.text,
        html: body.html,
        attachments: files.map(({ name, mime, data }) => ({ name, mime, data })),
      });
      finished.forEach((finish) => finish(true));
      filesRef.current = [];
      setFiles([]);
      onDone();
    } catch (error) {
      finished.forEach((finish) => finish(false));
      setError(
        typeof error === 'string' && error
          ? error
          : error instanceof Error && error.message
            ? error.message
            : 'Không gửi được thư.',
      );
      setBusy(false);
    }
  }
  const attachDisabled = busy || files.length + reading >= MAX_FILES;
  function renderSenderField() {
    return (
      <div className={recipientField}>
        <label htmlFor="compose-from">Gửi từ</label>
        <Select
          id="compose-from"
          value={from}
          disabled={busy}
          onChange={(event) => {
            if (event.target.value === ADD_ACCOUNT) onAddAccount?.();
            else {
              setFrom(event.target.value);
              setSignatureId(null);
            }
          }}
        >
          {accounts.map((settings) => (
            <option key={settings.email} value={settings.email}>
              {settings.name && settings.name !== settings.email
                ? `${settings.name} <${settings.email}>`
                : settings.email}
            </option>
          ))}
          {onAddAccount && <option value={ADD_ACCOUNT}>+ Thêm tài khoản…</option>}
        </Select>
      </div>
    );
  }

  function renderCopyControls() {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <RecipientField id="compose-to" label="Đến" value={to} onChange={setTo} disabled={busy} />
        <span className="flex gap-1 pb-1.5 [&_button]:cursor-pointer [&_button]:rounded-md [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-2 [&_button]:py-1 [&_button]:text-[13px]! [&_button]:font-semibold [&_button]:text-[#175cd3]! [&_button]:hover:bg-[#eff6ff]">
          {!showCc && (
            <button type="button" onClick={() => setShowCc(true)}>
              Cc
            </button>
          )}
          {!showBcc && (
            <button type="button" onClick={() => setShowBcc(true)}>
              Bcc
            </button>
          )}
        </span>
      </div>
    );
  }

  function renderSignaturePicker() {
    return (
      <div className="grid gap-1.5 pt-1.5 text-[13px] text-[#667085]">
        {signatures.items.length > 0 ? (
          <>
            <div className="flex items-center gap-2 [&_select]:max-w-65!">
              <span aria-hidden="true">--</span>
              <Select
                id="compose-signature"
                aria-label="Chữ ký"
                disabled={busy}
                value={signatureId ?? signatures.newMail}
                onChange={(event) => setSignatureId(event.target.value)}
              >
                <option value="">Không dùng chữ ký</option>
                {signatures.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </div>
            {activeSignature &&
              (activeSignatureHtml ? (
                <div
                  className="max-h-35 overflow-auto border-l-2 border-[#e4e7ec] pl-2.5 [overflow-wrap:anywhere]"
                  aria-label="Xem trước chữ ký"
                  dangerouslySetInnerHTML={{ __html: activeSignatureHtml }}
                />
              ) : (
                <div
                  className="max-h-35 overflow-auto border-l-2 border-[#e4e7ec] pl-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]"
                  aria-label="Xem trước chữ ký"
                >
                  {activeSignature.text}
                </div>
              ))}
          </>
        ) : (
          <div className="flex min-h-9 items-center justify-between gap-2 text-[13px] text-[#667085]">
            <span>Chưa có chữ ký cho {from || 'tài khoản này'}.</span>
            <button
              type="button"
              className={ui.btnSecondary}
              disabled={busy || !from}
              onClick={() => setEditingSignature(true)}
            >
              Thêm chữ ký
            </button>
          </div>
        )}
      </div>
    );
  }

  function renderSignatureEditor() {
    return (
      editingSignature && (
        <div className="grid w-full gap-2 border-t border-[#e4e7ec] bg-white px-6 pt-3 pb-4">
          <SignatureEditor
            key={from}
            email={from}
            name={accounts.find((settings) => settings.email === from)?.name}
            google={accounts.find((settings) => settings.email === from)?.provider === 'google'}
            close={() => {
              setEditingSignature(false);
              setSignatureVersion((value) => value + 1);
            }}
          />
          <button type="button" className={ui.btnSecondary} onClick={() => setEditingSignature(false)}>
            Đóng
          </button>
        </div>
      )
    );
  }

  function renderCopyFields() {
    return (
      <>
        {showCc && <RecipientField id="compose-cc" label="Cc" value={cc} onChange={setCc} disabled={busy} />}
        {showBcc && <RecipientField id="compose-bcc" label="Bcc" value={bcc} onChange={setBcc} disabled={busy} />}
      </>
    );
  }

  return (
    <>
      <form
        className={`grid w-full gap-2.5 px-6 pt-4 pb-6${dragging ? ' rounded-[10px] outline-2 outline-offset-4 outline-[#2850e0] outline-dashed' : ''}`}
        onDragOver={(event) => {
          if (hasFiles(event)) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          if (hasFiles(event)) {
            event.preventDefault();
            setDragging(false);
            void addFiles(Array.from(event.dataTransfer.files));
          }
        }}
        onPaste={(event) => {
          const pasted = Array.from(event.clipboardData.files);
          if (pasted.length) {
            event.preventDefault();
            void addFiles(pasted);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {renderSenderField()}
        {renderCopyControls()}
        {renderCopyFields()}
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 border-b border-[#eaecf0] [&_label]:text-xs [&_label]:font-semibold [&_label]:text-[#475467]">
          <label htmlFor="compose-subject">Tiêu đề</label>
          <input
            className="box-border min-h-9 w-full border-0 bg-transparent px-2.5 text-sm! outline-none!"
            id="compose-subject"
            value={subject}
            maxLength={300}
            disabled={busy}
            autoComplete="off"
            onChange={(event) => setSubject(event.target.value)}
          />
        </div>
        <RichTextComposer
          ref={editor}
          embedded
          variant="mail"
          placeholder="Soạn thư…"
          hint={null}
          disabled={busy}
          canSend={false}
          sending={busy}
          overLimit={false}
          onChange={setBody}
          onSubmit={() => {}}
          toolbar={
            <ChatInputTools
              disabled={busy}
              attachDisabled={attachDisabled}
              attachTitle={attachDisabled && !busy ? `Tối đa ${MAX_FILES} tệp` : 'Đính kèm tệp (tối đa 20 MB)'}
              onInsert={(text) => editor.current?.insert(text)}
              onAttach={() => fileInput.current?.click()}
            />
          }
        />
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            event.target.value = '';
            void addFiles(picked);
          }}
        />
        {(files.length > 0 || reading > 0) && renderAttachments(files, busy, removeFile, reading)}
        {renderSignaturePicker()}
        {fileStatus.view(from)}
        {error && (
          <p role="alert" className="text-[#b42318]">
            {error}
          </p>
        )}
        {renderSendActions(busy, reading, files, onCancel)}
      </form>
      {renderSignatureEditor()}
    </>
  );
}

function renderAttachments(files: Attached[], busy: boolean, removeFile: (index: number) => void, reading: number) {
  return (
    <ul
      className="m-0 flex list-none flex-wrap gap-1.5 border-t border-[#f2f4f7] p-0 dark:border-t-white/12"
      aria-label="Tệp đính kèm"
    >
      {files.map((attached, index) => (
        <li key={`${attached.name}:${attached.size}:${index}`} className={`${chip} text-[#344054] dark:text-[#e4e7ec]`}>
          <span title={attached.name}>{attached.name}</span>
          <small>{formatSize(attached.size)}</small>
          <button
            type="button"
            className="grid size-[18px] cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-[15px]! text-inherit! enabled:hover:bg-[#e4e7ec]"
            aria-label={`Bỏ ${attached.name}`}
            disabled={busy}
            onClick={() => removeFile(index)}
          >
            ×
          </button>
        </li>
      ))}
      {reading > 0 && <li className={`${chip} text-[#667085] italic dark:text-[#e4e7ec]`}>Đang đọc {reading} tệp…</li>}
    </ul>
  );
}

function renderSendActions(busy: boolean, reading: number, files: Attached[], onCancel: () => void) {
  return (
    <div className="sticky bottom-0 z-2 flex items-center justify-start gap-2 border-t border-[#eaecf0] bg-white py-2.5 dark:border-(--line) dark:bg-(--raised) dark:text-(--ink) [&_button]:py-0!">
      <button type="submit" className={ui.btnPrimary} disabled={busy || reading > 0}>
        {busy ? 'Đang gửi…' : reading ? 'Đang đọc tệp…' : 'Gửi'}
      </button>
      {busy && (
        <span className="text-[13px] text-[#475467]" role="status">
          Đang gửi thư{files.length ? ` kèm ${files.length} tệp` : ''}…
        </span>
      )}
      <button type="button" className={ui.btnSecondary + ' ml-auto'} disabled={busy} onClick={onCancel}>
        Hủy thư
      </button>
    </div>
  );
}
