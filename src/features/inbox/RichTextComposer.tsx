import { forwardRef, useLayoutEffect, useImperativeHandle, useRef, type FormEvent, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { cleanRichHtml, serializeRich } from '@/features/inbox/rich-html';

export type RichComposerHandle = { insert: (text: string) => void; clear: () => void; focus: () => void };
export type RichValue = { html: string; text: string };

const FORMATS: { command: string; label: string; content: ReactNode }[] = [
  { command: 'bold', label: 'In đậm (⌘B)', content: <b>B</b> },
  { command: 'italic', label: 'In nghiêng (⌘I)', content: <i>I</i> },
  { command: 'underline', label: 'Gạch chân (⌘U)', content: <u>U</u> },
  { command: 'insertUnorderedList', label: 'Danh sách chấm', content: '•' },
  { command: 'insertOrderedList', label: 'Danh sách số', content: '1.' },
];

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Rich-text message box (bold, italic, underline, lists, links) with the same look as the plain one. Pasted content becomes plain text.
export const RichTextComposer = forwardRef<RichComposerHandle, {
  placeholder: string; hint: ReactNode; disabled: boolean; canSend: boolean; sending: boolean; overLimit: boolean;
  toolbar?: ReactNode; onChange: (value: RichValue) => void; onSubmit: () => void; onPasteFiles?: (files: File[]) => void;
  /** Part of a bigger form (new mail): no send button of its own and Enter is a line break. */
  embedded?: boolean;
  initial?: { text: string; html?: string };
  editorLabel?: string;
}>(function RichTextComposer({ placeholder, hint, disabled, canSend, sending, overLimit, toolbar, onChange, onSubmit, onPasteFiles, embedded, initial, editorLabel = 'Soạn tin nhắn' }, ref) {
  const editor = useRef<HTMLDivElement>(null);
  const seed = useRef(initial);
  useLayoutEffect(() => {
    const node = editor.current, value = seed.current;
    if (!node || !value) return;
    if (value.html) node.innerHTML = cleanRichHtml(value.html);
    else node.innerText = value.text;
  }, []);
  const report = () => { if (editor.current) onChange(serializeRich(editor.current)); };
  useImperativeHandle(ref, () => ({
    insert: (text) => {
      editor.current?.focus();
      // A link from the link dialog becomes a real link; anything else (an emoji) is plain text.
      if (/^https?:\/\//i.test(text)) document.execCommand('insertHTML', false, `<a href="${escape(text)}">${escape(text)}</a>&nbsp;`);
      else document.execCommand('insertText', false, text);
      report();
    },
    clear: () => { if (editor.current) { editor.current.innerHTML = ''; report(); } },
    focus: () => editor.current?.focus(),
  }));
  const format = (command: string) => { editor.current?.focus(); document.execCommand(command); report(); };
  const submit = (event: FormEvent) => { event.preventDefault(); onSubmit(); };
  const Shell = embedded ? 'div' : 'form';
  return <Shell className="conversation-chat-input rich-composer" {...(embedded ? {} : { onSubmit: submit })}>
    <div className="conversation-chat-input-box">
      <div className="conversation-chat-input-toolbar rich-toolbar">
        {toolbar}
        {toolbar && <span className="rich-toolbar-separator" aria-hidden="true" />}
        <div className="rich-format-bar" role="toolbar" aria-label="Định dạng chữ">
          {FORMATS.map((item) => <button type="button" key={item.command} className="rich-format-button" aria-label={item.label} title={item.label} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => format(item.command)}>{item.content}</button>)}
          <button type="button" className="rich-format-button" aria-label="Xóa định dạng" title="Xóa định dạng" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => format('removeFormat')}><Icon name="close" size={13} /></button>
        </div>
      </div>
      <div className="conversation-chat-input-row">
        <div ref={editor} className="rich-editor" role="textbox" aria-multiline="true" aria-label={editorLabel} aria-invalid={overLimit} contentEditable={!disabled} suppressContentEditableWarning data-placeholder={placeholder}
          onInput={report} onDrop={initial ? e => e.preventDefault() : undefined}
          onKeyDown={(event) => { if (!embedded && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit(); } }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            event.preventDefault();
            if (files.length && onPasteFiles) { onPasteFiles(files); return; }
            const text = event.clipboardData.getData('text/plain');
            if (text) { document.execCommand('insertText', false, text); report(); }
          }} />
        {!embedded && <button type="submit" className="conversation-chat-input-send" disabled={!canSend} aria-label={sending ? 'Đang gửi' : 'Gửi'} title={sending ? 'Đang gửi…' : 'Gửi (Enter) · Shift+Enter xuống dòng'}><Icon name="plane" size={22} /></button>}
      </div>
      {hint && <span className="conversation-chat-input-hint">{hint}</span>}
    </div>
  </Shell>;
});
