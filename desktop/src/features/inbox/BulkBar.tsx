import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { createLabel, LABEL_COLORS, setLabelOnMany, useLabels } from '@/features/inbox/labels';
import { fold } from '@/features/inbox/search-text';
import { removeFromList } from '@/features/inbox/thread-preferences';
import { useEffect, useRef, useState } from 'react';

const barBtn = 'min-h-[30px] cursor-pointer border-none bg-transparent text-(--muted) hover:brightness-95';
const dialogBtn =
  'inline-flex min-h-10 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-transparent px-[18px] text-base leading-tight font-semibold text-white disabled:cursor-not-allowed';
const labelBtn =
  'inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border px-3.5 text-[13px] leading-tight font-semibold not-disabled:hover:brightness-95 disabled:cursor-not-allowed';
const labelInput = 'mb-2.5 w-full rounded-lg border border-(--border) bg-(--surface) p-2.5';

type Profile = { id: string; name: string; avatar?: string | null };
type Props = {
  profiles: Profile[];
  checked: Set<string>;
  onChange: (ids: Set<string>) => void;
  onDone: () => void;
};

export function BulkBar({
  profiles,
  checked,
  onChange,
  onDone,
  activeId,
  onCloseActive,
}: Props & { activeId?: string; onCloseActive: () => void }) {
  const [open, setOpen] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const ids = profiles.filter((profile) => checked.has(profile.id)).map((profile) => profile.id);
  const count = ids.length;
  function remove() {
    if (!count) return;
    removeFromList(ids);
    if (activeId && ids.includes(activeId)) onCloseActive();
    onDone();
  }
  const all = count > 0 && count === profiles.length;
  return (
    <>
      <div
        className="flex items-center gap-[5px] border-b border-(--line) bg-(--blue-soft) px-2 py-[7px] text-[13px] dark:bg-(--surface) dark:text-(--ink)"
        role="group"
        aria-label="Chọn hội thoại"
      >
        <button type="button" className={barBtn} onClick={onDone}>
          Hủy
        </button>
        <label className="flex flex-1 items-center gap-1 font-semibold text-(--blue)">
          <input
            type="checkbox"
            checked={all}
            aria-label="Chọn tất cả"
            onChange={() => onChange(new Set(all ? [] : profiles.map((profile) => profile.id)))}
          />
          Đã chọn {count}
        </label>
        <button
          type="button"
          className={`${barBtn} font-semibold text-[#d92d20] disabled:cursor-default disabled:text-(--muted) disabled:opacity-55 dark:text-[#ff8787]`}
          disabled={!count}
          aria-haspopup="dialog"
          onClick={() => confirm.current?.showModal()}
        >
          Xóa
        </button>
        <button
          type="button"
          className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-transparent bg-(--focus) px-2.5 text-[13px] leading-tight font-semibold text-white hover:brightness-95 dark:bg-(--blue-dark)"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          Nhãn
        </button>
      </div>
      <dialog ref={confirm} className={ui.dialog} aria-labelledby="bulk-title" aria-describedby="bulk-info">
        <h2 className="text-[17px]!" id="bulk-title">
          Xóa {count} hội thoại khỏi danh sách?
        </h2>
        <p className="text-sm leading-normal text-(--muted)" id="bulk-info">
          Chỉ ẩn trong Lumina. Tin nhắn gốc vẫn được giữ. Hội thoại sẽ hiện lại khi có tin mới.
        </p>
        <footer className="flex justify-end gap-2">
          <button type="button" className={`${dialogBtn} bg-[#344a3b]`} onClick={() => confirm.current?.close()}>
            Hủy
          </button>
          <button type="button" className={`${dialogBtn} bg-[#c5281c]`} disabled={!count} onClick={remove}>
            Xóa khỏi danh sách
          </button>
        </footer>
      </dialog>
      {open && <LabelDialog profiles={profiles} checked={checked} onCancel={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

function labelTargets(profiles: Props['profiles'], selection: ReadonlySet<string>, query: string) {
  const term = fold(query.trim());
  const matches: typeof profiles = [];
  const ids: string[] = [];
  for (const profile of profiles) {
    if (!term || fold(profile.name).includes(term)) matches.push(profile);
    if (selection.has(profile.id)) ids.push(profile.id);
  }
  return { matches, ids };
}

function LabelDialog({ profiles, checked, onCancel, onDone }: Omit<Props, 'onChange'> & { onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { labels } = useLabels();
  const [selection, setSelection] = useState(checked);
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState(labels[0]?.id ?? '');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { matches, ids } = labelTargets(profiles, selection, query);
  function apply(add: boolean) {
    if (!ids.length) return;
    const id = label || (add && createLabel(name, LABEL_COLORS[0]!));
    if (!id) {
      setError('Tên nhãn đã tồn tại hoặc đã đạt giới hạn nhãn.');
      return;
    }
    setLabelOnMany(ids, id, add);
    onDone();
  }
  function toggle(id: string) {
    const next = new Set(selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection(next);
  }
  return (
    <dialog
      className={ui.dialog + ' max-h-[92vh] text-(--text)'}
      aria-labelledby="profile-label-title"
      ref={dialog}
      onCancel={onCancel}
    >
      <h2 className="m-[0_0_16px]!" id="profile-label-title">
        Gắn nhãn
      </h2>
      <Select
        aria-label="Chọn nhãn"
        value={label}
        onChange={(event) => {
          setLabel(event.target.value);
          setError('');
        }}
      >
        {labels.map((label) => (
          <option key={label.id} value={label.id}>
            {label.name}
          </option>
        ))}
        <option value="">+ Tạo nhãn mới</option>
      </Select>
      {!label && (
        <input
          className={labelInput}
          placeholder="Tên nhãn mới"
          aria-label="Tên nhãn mới"
          maxLength={30}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
      )}
      <input
        className={labelInput}
        type="search"
        placeholder="Tìm theo tên…"
        aria-label="Tìm theo tên"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <section className="max-h-[40vh] overflow-auto" aria-label="Danh sách hồ sơ">
        {matches.map((profile) => (
          <label
            className="flex cursor-pointer items-center gap-2.5 rounded-lg p-2 [overflow-wrap:anywhere] hover:bg-[#eff4ff] has-checked:bg-[#eff4ff]"
            key={profile.id}
          >
            <input type="checkbox" checked={selection.has(profile.id)} onChange={() => toggle(profile.id)} />
            <ConversationAvatar name={profile.name} {...(profile.avatar != null && { image: profile.avatar })} />
            <span>{profile.name}</span>
          </label>
        ))}
        {!matches.length && <p>Không tìm thấy hồ sơ.</p>}
      </section>
      {error && (
        <p className="text-(--danger)" role="alert">
          {error}
        </p>
      )}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-(--border) pt-3.5">
        <button
          type="button"
          className={`${labelBtn} border-(--border) bg-(--surface) text-(--text)`}
          onClick={onCancel}
        >
          Hủy
        </button>
        {label && (
          <button
            type="button"
            className={`${labelBtn} border-(--border) bg-(--surface) text-(--text)`}
            disabled={!ids.length}
            onClick={() => apply(false)}
          >
            Gỡ nhãn
          </button>
        )}
        <button
          type="button"
          className={`${labelBtn} border-transparent bg-(--focus) text-white dark:bg-(--blue-dark)`}
          disabled={!ids.length || (!label && !name.trim())}
          onClick={() => apply(true)}
        >
          Gắn nhãn ({ids.length})
        </button>
      </footer>
    </dialog>
  );
}
