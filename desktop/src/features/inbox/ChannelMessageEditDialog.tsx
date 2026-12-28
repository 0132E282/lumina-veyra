import { ui } from '@/components/ui';
import { useEffect, useRef } from 'react';
import type { ChannelController } from '@/features/inbox/channel';

export type EditMessageDraft = {
  accountId: string;
  threadId: string;
  messageId: string;
  text: string;
};

export function ChannelMessageEditDialog({
  editing,
  onChange,
  onClose,
  editMessage,
}: {
  editing: EditMessageDraft | null;
  onChange: (draft: EditMessageDraft) => void;
  onClose: () => void;
  editMessage: ChannelController['editMessage'];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (editing && !dialog.current?.open) dialog.current?.showModal();
  }, [editing]);
  if (!editing) return null;
  return (
    <dialog
      ref={dialog}
      className={ui.dialog}
      aria-label="Sửa tin nhắn"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
        dialog.current?.close();
      }}
    >
      <h2>Sửa tin nhắn</h2>
      <form
        className={ui.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          const body = editing.text.trim();
          if (!body) return;
          void editMessage?.(editing.accountId, editing.threadId, editing.messageId, body);
          onClose();
          dialog.current?.close();
        }}
      >
        <label htmlFor="edit-message-text">Nội dung mới (một dòng, sửa trên chính Discord)</label>
        <textarea
          id="edit-message-text"
          className={`${ui.input} min-h-20 py-2`}
          rows={3}
          value={editing.text}
          maxLength={2000}
          autoFocus
          onChange={(event) => onChange({ ...editing, text: event.target.value.replace(/\s*\n\s*/g, ' ') })}
        />
        <div className={ui.dialogActions}>
          <button
            type="button"
            className={ui.btnSecondary}
            onClick={() => {
              onClose();
              dialog.current?.close();
            }}
          >
            Hủy
          </button>
          <button type="submit" className={ui.btnPrimary} disabled={!editing.text.trim()}>
            Lưu
          </button>
        </div>
      </form>
    </dialog>
  );
}
