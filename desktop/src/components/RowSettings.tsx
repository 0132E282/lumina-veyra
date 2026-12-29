import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Nút “Cài đặt” của một dòng tài khoản; các thao tác phụ nằm trong hộp thoại, bấm xong thì đóng. */
export function RowSettings({ name, children }: { name: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return (
    <>
      <button
        type="button"
        className={ui.btnSecondary + ' inline-flex items-center justify-center gap-1.5 whitespace-nowrap'}
        aria-haspopup="dialog"
        aria-label={'Cài đặt cho ' + name}
        onClick={() => setOpen(true)}
      >
        <Icon name="settings" size={17} />
        Cài đặt
      </button>
      {open &&
        createPortal(
          <dialog ref={dialog} className={ui.dialog} aria-label={'Cài đặt ' + name} onClose={() => setOpen(false)}>
            <h2>{name}</h2>
            <div className="grid gap-2" onClick={() => setOpen(false)}>
              {children}
              <button type="button" className={ui.btnSecondary}>
                Đóng
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
