import { removeFromList } from '@/features/inbox/thread-preferences';
import { useEffect, useRef, useState } from 'react';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { createLabel, LABEL_COLORS, setLabelOnMany, useLabels } from '@/features/inbox/labels';
import { fold } from '@/features/inbox/search-text';
import { Select } from "@/components/Select";

type Profile = { id: string; name: string; avatar?: string | null };
type Props = {
  profiles: Profile[];
  checked: Set<string>;
  onChange: (ids: Set<string>) => void;
  onDone: () => void;
};

export function BulkBar({ profiles, checked, onChange, onDone, activeId, onCloseActive }: Props & { activeId?: string; onCloseActive: () => void }) {
  const [open, setOpen] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const ids = profiles.filter(p => checked.has(p.id)).map(p => p.id);
  const count = ids.length;
  function remove() {
    if (!count) return;
    removeFromList(ids);
    if (activeId && ids.includes(activeId)) onCloseActive();
    onDone();
  }
  const all = count > 0 && count === profiles.length;
  return <>
    <div className="inbox-bulk-bar" role="group" aria-label="Chọn hội thoại">
      <button type="button" onClick={onDone}>Hủy</button>
      <label className="inbox-bulk-all">
        <input type="checkbox" checked={all} aria-label="Chọn tất cả"
          onChange={() => onChange(new Set(all ? [] : profiles.map(p => p.id)))} />
        Đã chọn {count}
      </label>
      <button type="button" className="bulk-delete" disabled={!count} aria-haspopup="dialog"
        onClick={() => confirm.current?.showModal()}>Xóa</button>
      <button type="button" className="button button-primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>Nhãn</button>
    </div>
    <dialog ref={confirm} className="key-dialog bulk-confirm" aria-labelledby="bulk-title" aria-describedby="bulk-info">
      <h2 id="bulk-title">Xóa {count} hội thoại khỏi danh sách?</h2>
      <p id="bulk-info">Chỉ ẩn trong Lumina. Tin nhắn gốc vẫn được giữ. Hội thoại sẽ hiện lại khi có tin mới.</p>
      <footer>
        <button type="button" className="button" onClick={() => confirm.current?.close()}>Hủy</button>
        <button type="button" className="button" disabled={!count} onClick={remove}>Xóa khỏi danh sách</button>
      </footer>
    </dialog>
    {open && <LabelDialog profiles={profiles} checked={checked} onCancel={() => setOpen(false)} onDone={onDone} />}
  </>;
}

function LabelDialog({ profiles, checked, onCancel, onDone }: Omit<Props, 'onChange'> & { onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { labels } = useLabels();
  const [selection, setSelection] = useState(checked);
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState(labels[0]?.id ?? '');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const term = fold(query.trim());
  const matches = term ? profiles.filter(p => fold(p.name).includes(term)) : profiles;
  const ids = profiles.filter(p => selection.has(p.id)).map(p => p.id);
  function apply(add: boolean) {
    if (!ids.length) return;
    const id = label || (add && createLabel(name, LABEL_COLORS[0]!));
    if (!id) { setError('Tên nhãn đã tồn tại hoặc đã đạt giới hạn nhãn.'); return; }
    setLabelOnMany(ids, id, add);
    onDone();
  }
  function toggle(id: string) {
    const next = new Set(selection);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelection(next);
  }
  return <dialog className="key-dialog profile-labels" aria-labelledby="profile-label-title" ref={dialog} onCancel={onCancel}>
    <h2 id="profile-label-title">Gắn nhãn</h2>
    <Select aria-label="Chọn nhãn" value={label} onChange={e => { setLabel(e.target.value); setError(''); }}>
      {labels.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      <option value="">+ Tạo nhãn mới</option>
    </Select>
    {!label && <input placeholder="Tên nhãn mới" aria-label="Tên nhãn mới" maxLength={30} value={name} onChange={e => { setName(e.target.value); setError(''); }} />}
    <input type="search" placeholder="Tìm theo tên…" aria-label="Tìm theo tên" value={query} onChange={e => setQuery(e.target.value)} />
    <section aria-label="Danh sách hồ sơ">
      {matches.map(p => <label key={p.id}>
        <input type="checkbox" checked={selection.has(p.id)} onChange={() => toggle(p.id)} />
        <ConversationAvatar name={p.name} image={p.avatar ?? undefined} />
        <span>{p.name}</span>
      </label>)}
      {!matches.length && <p>Không tìm thấy hồ sơ.</p>}
    </section>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" className="button" onClick={onCancel}>Hủy</button>
      {label && <button type="button" className="button" disabled={!ids.length} onClick={() => apply(false)}>Gỡ nhãn</button>}
      <button type="button" className="button button-primary" disabled={!ids.length || (!label && !name.trim())} onClick={() => apply(true)}>Gắn nhãn ({ids.length})</button>
    </footer>
  </dialog>;
}
