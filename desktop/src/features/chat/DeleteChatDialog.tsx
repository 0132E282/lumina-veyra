import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ui } from '@/components/ui';

/** Popup xác nhận xóa một cuộc trò chuyện. Esc hoặc Hủy để đóng. */
export function DeleteChatDialog({
  title,
  onConfirm,
  onCancel,
}: {
  title: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return createPortal(
    <dialog
      ref={dialog}
      className={ui.dialog + ' mt-[14vh]! mb-auto! w-[min(380px,calc(100%-32px))]! p-6! text-center'}
      aria-labelledby="delete-chat-title"
      aria-describedby="delete-chat-note"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id="delete-chat-title" className="mb-1.5!">
        Xóa cuộc trò chuyện này?
      </h2>
      <p
        id="delete-chat-note"
        className="m-0 mb-5 line-clamp-3 text-sm leading-normal wrap-anywhere text-[#667085] dark:text-(--muted)"
      >
        “{title}” sẽ bị xóa và không khôi phục được.
      </p>
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" className={ui.btnSecondary + ' min-h-10 justify-center'} autoFocus onClick={onCancel}>
          Hủy
        </button>
        <button
          type="button"
          className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-[7px] border border-[#d92d20] bg-[#d92d20] px-3 text-base font-[650] text-white hover:bg-[#b42318]"
          onClick={onConfirm}
        >
          Xóa
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
