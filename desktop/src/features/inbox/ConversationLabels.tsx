import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import {
  LABEL_COLORS,
  createLabel,
  deleteLabel,
  isFixedLabel,
  isLabelColor,
  labelPrompt,
  labelPromptLimit,
  moveLabel,
  saveLabelPrompt,
  updateLabel,
  useLabels,
  type InboxLabel,
} from '@/features/inbox/labels';
import { useEffect, useRef, useState } from 'react';

const swatch = 'size-5 cursor-pointer rounded-full border-2 border-transparent p-0';
const customSwatch =
  'relative block size-5 cursor-pointer overflow-hidden rounded-full border-2 bg-[conic-gradient(#f04438,#f79009,#12b76a,#06aed4,#0068ff,#7a5af8,#ee46bc,#f04438)] [&_input]:absolute [&_input]:-inset-1.5 [&_input]:size-8 [&_input]:cursor-pointer [&_input]:border-0 [&_input]:p-0 [&_input]:opacity-0';
const swatches = 'flex flex-wrap gap-2';
const iconButton = 'grid size-[30px] shrink-0 place-items-center border-0 bg-transparent';
const aiEdit =
  iconButton +
  ' cursor-pointer rounded-lg text-(--muted) hover:bg-(--blue-soft) hover:text-(--blue) data-[active=true]:bg-(--blue-soft) data-[active=true]:text-(--blue) aria-expanded:bg-(--blue-soft) aria-expanded:text-(--blue)';
const pinButton =
  'grid size-[30px] flex-none cursor-pointer place-items-center rounded-[7px] border-0 bg-transparent p-0 text-(--muted) hover:bg-(--blue-soft) hover:text-(--blue) aria-pressed:bg-(--blue-soft) aria-pressed:text-(--blue)';
const nameInput =
  'min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm! hover:border-[#e4e7ec] focus:border-[#0068ff] focus:bg-white focus:outline-0 read-only:cursor-default read-only:border-transparent read-only:bg-transparent read-only:text-[15px]! read-only:text-(--ink) read-only:hover:border-transparent read-only:focus:border-transparent read-only:focus:bg-transparent dark:border-(--line) dark:bg-(--raised) dark:text-(--ink) dark:read-only:border-transparent dark:read-only:bg-transparent';

export function LabelChip({ label, onRemove }: { label: InboxLabel; onRemove?: () => void }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-[5px] rounded-full px-2 py-px text-[11px] leading-[18px] font-semibold whitespace-nowrap"
      style={{ background: `${label.color}1f`, color: label.color }}
    >
      <i
        className="inline-block size-2 flex-none rounded-full"
        style={{ background: label.color }}
        aria-hidden="true"
      />
      {label.name}
      {onRemove && (
        <button
          className="grid cursor-pointer place-items-center border-0 bg-transparent p-0 text-inherit!"
          type="button"
          aria-label={`Bỏ nhãn ${label.name}`}
          title="Bỏ nhãn"
          onClick={onRemove}
        >
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  );
}

// Dialog to create, rename, recolour and delete labels.
export type LabelPins = { pinScope: string; togglePin: (id: string) => void };

export function LabelPin({
  label,
  pinScope,
  togglePin,
  className,
}: LabelPins & { label: InboxLabel; className?: string }) {
  const pinned = label.pinnedIn?.includes(pinScope) ?? false;
  const action = pinned ? 'Bỏ ghim' : 'Ghim';
  return (
    <button
      type="button"
      className={'label-pin ' + (className ?? '')}
      aria-pressed={pinned}
      aria-label={action + ' nhãn ' + label.name}
      title={pinned ? 'Bỏ ghim khỏi thanh bên' : 'Ghim vào thanh bên'}
      onClick={() => togglePin(label.id)}
    >
      <Icon name="pin" size={16} />
    </button>
  );
}

// Preset colours plus a free colour input; the caller decides what picking means.
function ColorSwatches({
  value,
  groupLabel,
  colorLabel,
  customLabel,
  onPick,
}: {
  value: string;
  groupLabel?: string;
  colorLabel: (color: string) => string;
  customLabel: string;
  onPick: (color: string, event?: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <span className={swatches} role="group" aria-label={groupLabel}>
      {LABEL_COLORS.map((item) => (
        <button
          type="button"
          key={item}
          className={swatch + (item === value ? ' border-[#101828]' : '')}
          style={{ background: item }}
          aria-label={colorLabel(item)}
          aria-pressed={item === value}
          onClick={(event) => onPick(item, event)}
        />
      ))}
      <label
        className={customSwatch + (LABEL_COLORS.includes(value) ? ' border-transparent' : ' border-[#101828]')}
        title="Chọn màu khác"
      >
        <input
          type="color"
          value={isLabelColor(value) ? value : LABEL_COLORS[0]}
          aria-label={customLabel}
          onChange={(event) => onPick(event.target.value)}
        />
      </label>
    </span>
  );
}

function PromptInput({
  text,
  change,
  className = '',
}: {
  text: string;
  change: (value: string) => void;
  className?: string;
}) {
  return (
    <textarea
      className={
        'box-border block w-full resize-y rounded-[9px] border border-(--line) bg-(--surface) p-2.5 text-sm! leading-normal! text-(--ink) ' +
        className
      }
      aria-label="Hướng dẫn AI cho nhãn"
      rows={3}
      maxLength={labelPromptLimit}
      value={text}
      onChange={(event) => change(event.target.value)}
      placeholder="Ví dụ: Xưng em, gọi khách là anh/chị. Trả lời lịch sự, rõ ràng."
    />
  );
}

export function ConversationLabels({
  onClose,
  account,
  accountName,
  ...pins
}: LabelPins & {
  onClose: () => void;
  account?: string;
  accountName: string;
}) {
  const [prompt, setPrompt] = useState('');
  const [editing, setEditing] = useState('');
  const [draft, setDraft] = useState('');
  const { labels } = useLabels();
  const [drag, setDrag] = useState<InboxLabel | null>(null);
  const [over, setOver] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLORS[0]!);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function add() {
    if (!name.trim()) {
      setError('Nhập tên nhãn.');
      return;
    }
    const id = createLabel(name, color);
    if (!id) {
      setError(labels.length >= 30 ? 'Tối đa 30 nhãn.' : 'Tên nhãn đã tồn tại.');
      return;
    }
    if (account && prompt.trim()) saveLabelPrompt(id, account, prompt);
    setPrompt('');
    setName('');
    setError('');
  }
  function handleDragOver(event: React.DragEvent, label: InboxLabel) {
    if (!drag) return;
    event.preventDefault();
    setOver(label.id);
  }
  function handleDrop(event: React.DragEvent, label: InboxLabel) {
    if (!drag) return;
    event.preventDefault();
    moveLabel(drag.id, label.id);
    setDrag(null);
    setOver('');
  }
  function handleDragStart(event: React.DragEvent, label: InboxLabel) {
    event.dataTransfer.setData('text/plain', label.id);
    event.dataTransfer.effectAllowed = 'move';
    setDrag(label);
  }
  function handleReorderKey(event: React.KeyboardEvent, label: InboxLabel) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const next = labels[labels.indexOf(label) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next) moveLabel(label.id, next.id);
  }
  return (
    <dialog
      ref={dialog}
      className={ui.dialog + ' max-h-[90dvh] w-[min(760px,calc(100vw-28px))]! overflow-auto px-4! pt-0! pb-4!'}
      aria-labelledby="label-manager-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="-mx-4 flex items-center justify-between gap-3 border-b border-(--line) py-2.5 pr-3.5 pl-[18px]">
        <h2 className="m-0! text-[17px]!" id="label-manager-title">
          Quản lý thẻ phân loại
        </h2>
        <button
          type="button"
          className="grid size-[30px] flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-[#475467] hover:bg-[#f2f4f7] dark:text-(--muted)"
          aria-label="Đóng"
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
      </header>
      <form
        className="mt-4 mb-3 grid gap-2.5 rounded-xl border border-[#e4e7ec] bg-[#f9fafb] p-3 dark:border-(--line) dark:bg-[#141414]"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <div className="flex items-center gap-2">
          <span className="size-[18px] flex-none rounded-full" style={{ background: color }} aria-hidden="true" />
          <input
            className="min-w-0 flex-1 rounded-lg border border-[#d0d5dd] px-2.5 py-[7px] text-sm! dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)"
            value={name}
            maxLength={30}
            placeholder="Tên nhãn mới"
            aria-label="Tên nhãn mới"
            autoFocus
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
          <button
            type="submit"
            className={ui.btnPrimary + ' min-h-[34px]! flex-none px-[18px]! text-sm!'}
            disabled={!name.trim()}
          >
            Thêm
          </button>
        </div>
        <ColorSwatches
          value={color}
          groupLabel="Màu nhãn mới"
          colorLabel={(item) => `Chọn màu ${item}`}
          customLabel="Chọn màu tùy chỉnh"
          onPick={setColor}
        />
        {account && (
          <details>
            <summary className="flex cursor-pointer items-center gap-1.5 text-sm text-(--blue) [&::-webkit-details-marker]:hidden">
              <Icon name="ai" size={16} />
              Hướng dẫn AI (tùy chọn)
            </summary>
            <PromptInput className="mt-2" text={prompt} change={setPrompt} />
          </details>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
      <h3 className="mt-4 mb-3 text-[15px] font-medium">Danh sách thẻ phân loại</h3>
      <ul className="m-0 grid max-h-[min(56dvh,490px)] list-none gap-2 overflow-y-auto p-0">
        {labels.map((label) => (
          <li
            className="relative ml-7 flex min-h-12 flex-wrap items-center gap-1 rounded-lg bg-[#edf0f4] px-2.5 py-1.5 hover:bg-[#f9fafb] data-[over=true]:shadow-[inset_0_0_0_2px_var(--blue)] dark:bg-[#191919] dark:hover:bg-[#141414]"
            key={label.id}
            data-over={over === label.id}
            onDragOver={(event) => handleDragOver(event, label)}
            onDrop={(event) => handleDrop(event, label)}
          >
            <button
              type="button"
              className="absolute top-1 -left-7 grid h-10 w-[26px] shrink-0 cursor-grab place-items-center border-0 bg-none p-0 text-(--muted) [&_svg]:pointer-events-none"
              draggable
              aria-label={'Sắp xếp ' + label.name}
              title="Kéo để sắp xếp hoặc dùng phím ↑ ↓"
              onDragStart={(event) => handleDragStart(event, label)}
              onDragEnd={() => {
                setDrag(null);
                setOver('');
              }}
              onKeyDown={(event) => handleReorderKey(event, label)}
            >
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                <path d="M4 6h12M4 10h12M4 14h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
            <details className="relative [&[open]>span]:absolute [&[open]>span]:top-[30px] [&[open]>span]:left-0 [&[open]>span]:z-5 [&[open]>span]:w-[148px] [&[open]>span]:rounded-[10px] [&[open]>span]:border [&[open]>span]:border-[#e4e7ec] [&[open]>span]:bg-white [&[open]>span]:p-2.5 [&[open]>span]:shadow-[0_8px_24px_rgb(16_24_40/16%)]">
              <summary
                className="grid size-[26px] cursor-pointer list-none place-items-center rounded-full [&::-webkit-details-marker]:hidden"
                aria-label={`Đổi màu nhãn ${label.name}`}
              >
                <i
                  className="h-[15px] w-5 rounded-xs [clip-path:polygon(0_0,68%_0,100%_50%,68%_100%,0_100%)]"
                  style={{ background: label.color }}
                />
              </summary>
              <ColorSwatches
                value={label.color}
                colorLabel={(item) => `Màu ${item}`}
                customLabel={`Màu tùy chỉnh cho nhãn ${label.name}`}
                onPick={(item, event) => {
                  updateLabel(label.id, { color: item });
                  event?.currentTarget.closest('details')?.removeAttribute('open');
                }}
              />
            </details>
            <input
              className={nameInput}
              readOnly={isFixedLabel(label)}
              defaultValue={label.name}
              maxLength={30}
              aria-label={`Tên nhãn ${label.name}`}
              onBlur={(event) => {
                const value = event.target.value;
                if (value.trim() && value.trim() !== label.name) updateLabel(label.id, { name: value });
                else event.target.value = label.name;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
            {account && (
              <button
                className={aiEdit}
                type="button"
                aria-expanded={editing === label.id}
                data-active={!!labelPrompt(label, account)}
                title="Hướng dẫn AI"
                aria-label={'Hướng dẫn AI cho ' + label.name}
                onClick={() => {
                  setEditing(editing === label.id ? '' : label.id);
                  setDraft(labelPrompt(label, account));
                }}
              >
                <Icon name="ai" size={17} />
              </button>
            )}
            <LabelPin className={pinButton} label={label} {...pins} />
            <button
              type="button"
              className={iconButton + ' cursor-pointer rounded-md text-[#b42318] hover:bg-[#fef3f2]'}
              aria-label={`Xóa nhãn ${label.name}`}
              title="Xóa nhãn"
              onClick={() => deleteLabel(label.id)}
            >
              <Icon name="trash" size={16} />
            </button>
            {account && editing === label.id && (
              <form
                className="flex-[0_0_100%]"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveLabelPrompt(label.id, account, draft);
                  setEditing('');
                }}
              >
                <small className="mb-1.5 block text-(--muted)">Hướng dẫn AI · {accountName}</small>
                <PromptInput text={draft} change={setDraft} />
                <footer className="mt-2 flex justify-end gap-2 [&_button]:min-h-[34px]! [&_button]:px-[18px]! [&_button]:text-sm!">
                  <button type="button" className={ui.btnSecondary} onClick={() => setEditing('')}>
                    Hủy
                  </button>
                  <button
                    className={ui.btnPrimary}
                    type="submit"
                    disabled={draft.trim() === labelPrompt(label, account)}
                  >
                    {draft.trim() ? 'Lưu' : 'Xóa hướng dẫn'}
                  </button>
                </footer>
              </form>
            )}
          </li>
        ))}
      </ul>
    </dialog>
  );
}
