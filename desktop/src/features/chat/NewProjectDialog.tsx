import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ui } from '@/components/ui';

/** Popup tạo project. Enter để tạo, Esc hoặc Hủy để đóng. */
export function NewProjectDialog({ onCreate, onCancel }: { onCreate: (name: string) => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  useEffect(() => dialog.current?.showModal(), []);
  return createPortal(
    <dialog
      ref={dialog}
      className={ui.dialog}
      aria-labelledby="new-project-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) onCreate(name.trim());
        }}
      >
        <h2 id="new-project-title">Project mới</h2>
        <input
          className="box-border min-h-11 w-full rounded-lg border border-(--line) bg-(--surface) px-3 text-[15px] text-(--ink)"
          autoFocus
          maxLength={60}
          aria-label="Tên project"
          placeholder="Tên project"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary} onClick={onCancel}>
            Hủy
          </button>
          <button className={`${ui.button} ${ui.btnPrimaryTone}`} disabled={!name.trim()}>
            Tạo
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
