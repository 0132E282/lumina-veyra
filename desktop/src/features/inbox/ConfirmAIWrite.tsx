import { ui } from '@/components/ui';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Explicit consent for AI to send messages from one account. Nothing is saved until "Cho phép". */
export function ConfirmAIWrite({
  name,
  conversation = false,
  open,
  onConfirm,
  onCancel,
}: {
  name: string;
  conversation?: boolean;
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      cancel.current?.focus();
    }
    if (!open && node.open) node.close();
  }, [open]);
  return createPortal(
    <dialog
      ref={dialog}
      className={ui.dialog}
      aria-labelledby="ai-write-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id="ai-write-title">Cho phép AI đọc và nhắn tin?</h2>
      <p className="m-0 mb-4 text-sm leading-normal text-(--muted) [overflow-wrap:anywhere]">
        {conversation ? <>AI sẽ tự soạn và GỬI tin nhắn từ tài khoản {name} trong hội thoại này sau khi bạn nhấn Lưu. Quyền chỉ áp dụng cho hội thoại này và có thể tắt trong cài đặt hội thoại.</> : <>AI sẽ tự soạn và GỬI tin nhắn từ tài khoản {name} tới người khác. Chỉ áp dụng cho tài khoản này. Bạn có thể tắt bất cứ lúc nào trong Cài đặt tài khoản.</>}
      </p>
      <div className={ui.dialogActions}>
        <button ref={cancel} type="button" className={ui.btnSecondary} onClick={onCancel}>
          Hủy
        </button>
        <button type="button" className={ui.btnPrimary} onClick={onConfirm}>
          Cho phép
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
