import { Icon } from '@/components/Icon';
import { composerStyle } from '@/features/inbox/ConversationChatInput';
import { cleanRichHtml, serializeRich } from '@/features/inbox/rich-html';
import { StagedFilesBar, useStagedFiles } from '@/features/inbox/StagedFiles';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';

export type RichComposerHandle = { insert: (text: string) => void; clear: () => void; focus: () => void };
export type RichValue = { html: string; text: string };

const FORMATS: { command: string; label: string; content: ReactNode }[] = [
  { command: 'bold', label: 'In đậm (⌘B)', content: <b>B</b> },
  { command: 'italic', label: 'In nghiêng (⌘I)', content: <i>I</i> },
  { command: 'underline', label: 'Gạch chân (⌘U)', content: <u>U</u> },
  { command: 'insertUnorderedList', label: 'Danh sách chấm', content: '•' },
  { command: 'insertOrderedList', label: 'Danh sách số', content: '1.' },
];

// Biến thể do nơi dùng chọn: 'chat' (mặc định), 'mail' (soạn thư, ô nhập cao hơn) và 'signature' (chữ ký: có viền bo, thanh công cụ gọn).
export type RichVariant = 'chat' | 'mail' | 'signature';
const formatButton =
  'grid h-7 min-h-7! min-w-7 cursor-pointer place-items-center rounded-md! border-0! bg-transparent! px-1.5! py-0! text-[14px]! leading-none! font-semibold! enabled:hover:bg-[#f2f4f7]! disabled:cursor-not-allowed disabled:opacity-40';
const formatColor = {
  chat: ' text-[#475467] enabled:hover:text-[#101828] dark:text-(--muted)',
  mail: ' text-[#475467] enabled:hover:text-[#101828] dark:text-(--muted)',
  signature: ' text-(--ink)!',
};
const shellStyle = {
  chat: composerStyle.form,
  mail: composerStyle.form,
  signature:
    'min-w-0 shrink-0 overflow-hidden rounded-[10px] border border-(--line) bg-(--surface) p-0 focus-within:border-(--blue) dark:text-(--ink)',
};
const toolbarStyle = {
  chat: composerStyle.toolbar,
  mail: composerStyle.toolbar,
  signature: composerStyle.toolbar.replace(
    'border-b border-b-[#e4e7ec] px-4 py-1.5',
    'border-b border-b-(--line) px-2.5 py-1.5',
  ),
};
const editorSize = {
  chat: 'px-1 py-2.5 text-[14px]',
  mail: 'min-h-60 px-1 py-2.5 text-[14px]',
  signature: 'min-h-35 p-3 text-[15px]',
};

const editorStyle =
  'max-h-[220px] min-w-0 flex-1 overflow-y-auto leading-normal outline-0 [overflow-wrap:anywhere] empty:before:pointer-events-none empty:before:text-[#98a2b3] empty:before:content-[attr(data-placeholder)] [&_a]:text-[#175cd3] [&_ol]:my-1 [&_ol]:pl-[22px] [&_p]:m-0 [&_ul]:my-1 [&_ul]:pl-[22px]';

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Rich-text message box (bold, italic, underline, lists, links) with the same look as the plain one. Pasted content becomes plain text.
export const RichTextComposer = forwardRef<
  RichComposerHandle,
  {
    placeholder: string;
    hint: ReactNode;
    disabled: boolean;
    canSend: boolean;
    sending: boolean;
    overLimit: boolean;
    toolbar?: ReactNode;
    onChange: (value: RichValue) => void;
    onSubmit: () => void;
    onPasteFiles?: (files: File[]) => void;
    /** Part of a bigger form (new mail): no send button of its own and Enter is a line break. */
    embedded?: boolean;
    initial?: { text: string; html?: string };
    editorLabel?: string;
    variant?: RichVariant;
  }
>(function RichTextComposer(
  {
    placeholder,
    hint,
    disabled,
    canSend,
    sending,
    overLimit,
    toolbar,
    onChange,
    onSubmit,
    onPasteFiles,
    embedded,
    initial,
    editorLabel = 'Soạn tin nhắn',
    variant = 'chat',
  },
  ref,
) {
  const editor = useRef<HTMLDivElement>(null);
  const seed = useRef(initial);
  useLayoutEffect(() => {
    const node = editor.current,
      value = seed.current;
    if (!node || !value) return;
    if (value.html) node.innerHTML = cleanRichHtml(value.html);
    else node.innerText = value.text;
  }, []);
  const report = () => {
    if (editor.current) onChange(serializeRich(editor.current));
  };
  useImperativeHandle(ref, () => ({
    insert: (text) => {
      editor.current?.focus();
      // A link from the link dialog becomes a real link; anything else (an emoji) is plain text.
      if (/^https?:\/\//i.test(text))
        document.execCommand('insertHTML', false, `<a href="${escape(text)}">${escape(text)}</a>&nbsp;`);
      else document.execCommand('insertText', false, text);
      report();
    },
    clear: () => {
      if (editor.current) {
        editor.current.innerHTML = '';
        report();
      }
    },
    focus: () => editor.current?.focus(),
  }));
  const format = (command: string) => {
    editor.current?.focus();
    document.execCommand(command);
    report();
  };
  const staging = useStagedFiles(embedded ? null : onPasteFiles, 'rich');
  const submitAll = () => {
    const sentFiles = staging.flush();
    if (canSend || !sentFiles) onSubmit();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    submitAll();
  };
  const Shell = embedded ? 'div' : 'form';
  function renderEditorActions() {
    return (
      <div className={composerStyle.row(!!hint)}>
        <div
          ref={editor}
          className={editorStyle + ' ' + editorSize[variant] + (disabled ? ' text-[#98a2b3] cursor-not-allowed' : '')}
          role="textbox"
          aria-multiline="true"
          aria-label={editorLabel}
          aria-invalid={overLimit}
          contentEditable={!disabled}
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={report}
          {...(initial && { onDrop: (event) => event.preventDefault() })}
          onKeyDown={(event) => {
            if (!embedded && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submitAll();
            }
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            event.preventDefault();
            if (files.length && onPasteFiles) {
              if (embedded) onPasteFiles(files);
              else staging.add(files);
              return;
            }
            const text = event.clipboardData.getData('text/plain');
            if (text) {
              document.execCommand('insertText', false, text);
              report();
            }
          }}
        />
        {!embedded && (
          <button
            type="submit"
            className={composerStyle.send}
            disabled={!canSend && !staging.staged.length}
            aria-label={sending ? 'Đang gửi' : 'Gửi'}
            title={sending ? 'Đang gửi…' : 'Gửi (Enter) · Shift+Enter xuống dòng'}
          >
            <Icon name="plane" size={22} />
          </button>
        )}
      </div>
    );
  }
  function renderFormatToolbar() {
    return (
      <div className={toolbarStyle[variant]}>
        {toolbar}
        {toolbar && <span className="mx-2 my-0 h-[18px] w-px bg-[#e4e7ec]" aria-hidden="true" />}
        <div className="flex items-center gap-0.5" role="toolbar" aria-label="Định dạng chữ">
          {FORMATS.map((item) => (
            <button
              type="button"
              key={item.command}
              data-rich-format
              className={formatButton + formatColor[variant]}
              aria-label={item.label}
              title={item.label}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => format(item.command)}
            >
              {item.content}
            </button>
          ))}
          <button
            type="button"
            data-rich-format
            className={formatButton + formatColor[variant]}
            aria-label="Xóa định dạng"
            title="Xóa định dạng"
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('removeFormat')}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      </div>
    );
  }
  return (
    <Shell className={shellStyle[variant]} {...(embedded ? {} : { onSubmit: submit })}>
      <div className={composerStyle.box}>
        {renderFormatToolbar()}
        {!embedded && <StagedFilesBar files={staging.staged} onRemove={staging.remove} />}
        {renderEditorActions()}
        {hint && <span className={composerStyle.hint}>{hint}</span>}
      </div>
    </Shell>
  );
});
