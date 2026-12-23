import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { moveLabel, isFixedLabel, labelPrompt, labelPromptLimit, saveLabelPrompt, LABEL_COLORS, isLabelColor, createLabel, deleteLabel, updateLabel, useLabels, type InboxLabel } from '@/features/inbox/labels';

export function LabelChip({ label, onRemove }: { label: InboxLabel; onRemove?: () => void }) {
  return <span className="label-chip" style={{ background: `${label.color}1f`, color: label.color }}><i style={{ background: label.color }} aria-hidden="true" />{label.name}{onRemove && <button type="button" aria-label={`Bỏ nhãn ${label.name}`} title="Bỏ nhãn" onClick={onRemove}><Icon name="close" size={10} /></button>}</span>;
}

// Dialog to create, rename, recolour and delete labels.
export type LabelPins = { pinScope: string; togglePin: (id: string) => void };

export function LabelPin({ label, pinScope, togglePin }: LabelPins & { label: InboxLabel }) {
  const pinned = label.pinnedIn?.includes(pinScope) ?? false;
  const action = pinned ? 'Bỏ ghim' : 'Ghim';
  return <button type="button" className="label-pin" aria-pressed={pinned}
    aria-label={action + ' nhãn ' + label.name} title={pinned ? 'Bỏ ghim khỏi thanh bên' : 'Ghim vào thanh bên'}
    onClick={() => togglePin(label.id)}><Icon name="pin" size={16} /></button>;
}

function PromptInput({ text, change }: { text: string; change: (value: string) => void }) {
  return <textarea className="label-prompt" aria-label="Hướng dẫn AI cho nhãn" rows={3}
    maxLength={labelPromptLimit} value={text} onChange={e => change(e.target.value)}
    placeholder="Ví dụ: Xưng em, gọi khách là anh/chị. Trả lời lịch sự, rõ ràng." />;
}

export function ConversationLabels({ onClose, account, accountName, ...pins }: LabelPins & {
  onClose: () => void; account?: string; accountName: string;
}) {
  const [prompt, setPrompt] = useState('');
  const [editing, setEditing] = useState('');
  const [draft, setDraft] = useState('');
  const { labels } = useLabels();
  const [drag, setDrag] = useState<InboxLabel>();
  const [over, setOver] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLORS[0]!);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  function add() {
    if (!name.trim()) { setError('Nhập tên nhãn.'); return; }
    const id = createLabel(name, color);
    if (!id) { setError(labels.length >= 30 ? 'Tối đa 30 nhãn.' : 'Tên nhãn đã tồn tại.'); return; }
    if (account && prompt.trim()) saveLabelPrompt(id, account, prompt);
    setPrompt('');
    setName(''); setError('');
  }
  return <dialog ref={dialog} className="key-dialog label-manager" aria-labelledby="label-manager-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="label-manager-header"><h2 id="label-manager-title">Quản lý thẻ phân loại</h2>
      <button type="button" className="label-manager-close" aria-label="Đóng" onClick={onClose}><Icon name="close" size={20} /></button>
    </header>
    <form className="label-manager-add" onSubmit={(event) => { event.preventDefault(); add(); }}>
      <div className="label-manager-add-row">
        <span className="label-manager-preview" style={{ background: color }} aria-hidden="true" />
        <input value={name} maxLength={30} placeholder="Tên nhãn mới" aria-label="Tên nhãn mới" autoFocus onChange={(event) => { setName(event.target.value); setError(''); }} />
        <button type="submit" className="button button-primary" disabled={!name.trim()}>Thêm</button>
      </div>
      <span className="label-manager-swatches" role="group" aria-label="Màu nhãn mới">{LABEL_COLORS.map((item) => <button type="button" key={item} className={item === color ? 'active' : ''} style={{ background: item }} aria-label={`Chọn màu ${item}`} aria-pressed={item === color} onClick={() => setColor(item)} />)}<label className={'label-manager-custom' + (LABEL_COLORS.includes(color) ? '' : ' active')} title="Chọn màu khác"><input type="color" value={isLabelColor(color) ? color : LABEL_COLORS[0]} aria-label="Chọn màu tùy chỉnh" onChange={(event) => setColor(event.target.value)} /></label></span>
      {account && <details className="label-ai-add"><summary><Icon name="ai" size={16} />Hướng dẫn AI (tùy chọn)</summary>
        <PromptInput text={prompt} change={setPrompt} />
      </details>}
      {error && <p role="alert" className="conversation-chat-dialog-error">{error}</p>}
    </form>
    <h3>Danh sách thẻ phân loại</h3>
    <ul className="label-manager-list">
      {labels.map(label => <li key={label.id} data-over={over === label.id}
        onDragOver={event => {
          if (!drag) return;
          event.preventDefault();
          setOver(label.id);
        }}
        onDrop={event => {
          if (!drag) return;
          event.preventDefault();
          moveLabel(drag.id, label.id);
          setDrag(undefined); setOver('');
        }}>
        <button type="button" className="label-grip" draggable aria-label={'Sắp xếp ' + label.name}
          title="Kéo để sắp xếp hoặc dùng phím ↑ ↓"
          onDragStart={e => {
            e.dataTransfer.setData('text/plain', label.id);
            e.dataTransfer.effectAllowed = 'move';
            setDrag(label);
          }}
          onDragEnd={() => { setDrag(undefined); setOver(''); }}
          onKeyDown={e => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            const next = labels[labels.indexOf(label) + (e.key === 'ArrowUp' ? -1 : 1)];
            if (next) moveLabel(label.id, next.id);
          }}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        </button>
        <details className="label-manager-color"><summary aria-label={`Đổi màu nhãn ${label.name}`}><i style={{ background: label.color }} /></summary><span className="label-manager-swatches" role="group">{LABEL_COLORS.map((item) => <button type="button" key={item} className={item === label.color ? 'active' : ''} style={{ background: item }} aria-label={`Màu ${item}`} aria-pressed={item === label.color} onClick={(event) => { updateLabel(label.id, { color: item }); event.currentTarget.closest('details')?.removeAttribute('open'); }} />)}<label className={'label-manager-custom' + (LABEL_COLORS.includes(label.color) ? '' : ' active')} title="Chọn màu khác"><input type="color" value={isLabelColor(label.color) ? label.color : LABEL_COLORS[0]} aria-label={`Màu tùy chỉnh cho nhãn ${label.name}`} onChange={(event) => updateLabel(label.id, { color: event.target.value })} /></label></span></details>
        <input readOnly={isFixedLabel(label)} defaultValue={label.name} maxLength={30} aria-label={`Tên nhãn ${label.name}`} onBlur={(event) => { const value = event.target.value; if (value.trim() && value.trim() !== label.name) updateLabel(label.id, { name: value }); else event.target.value = label.name; }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        {account && <button className="label-ai-edit" type="button" aria-expanded={editing === label.id}
          data-active={!!labelPrompt(label, account)} title="Hướng dẫn AI" aria-label={'Hướng dẫn AI cho ' + label.name}
          onClick={() => { setEditing(editing === label.id ? '' : label.id); setDraft(labelPrompt(label, account)); }}>
          <Icon name="ai" size={17} />
        </button>}
        <LabelPin label={label} {...pins} />
        <button type="button" className="label-manager-delete" aria-label={`Xóa nhãn ${label.name}`} title="Xóa nhãn" onClick={() => deleteLabel(label.id)}><Icon name="trash" size={16} /></button>
        {account && editing === label.id && <form className="label-ai-form" onSubmit={e => {
          e.preventDefault();
          saveLabelPrompt(label.id, account, draft);
          setEditing('');
        }}>
          <small>Hướng dẫn AI · {accountName}</small>
          <PromptInput text={draft} change={setDraft} />
          <footer>
            <button type="button" className="chat-secondary-button" onClick={() => setEditing('')}>Hủy</button>
            <button className="button button-primary" type="submit" disabled={draft.trim() === labelPrompt(label, account)}>{draft.trim() ? 'Lưu' : 'Xóa hướng dẫn'}</button>
          </footer>
        </form>}
      </li>)}
    </ul>

  </dialog>;
}
