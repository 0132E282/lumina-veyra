import { sourceSnapshot, type Source } from '@/features/inbox/ai-sources';
import { useEffect, useRef, useState } from 'react';

const draftButton =
  'cursor-pointer rounded-[10px] border-0 px-3.75 py-2.25 text-inherit hover:enabled:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)] disabled:cursor-default disabled:opacity-50';

export function DraftReview({
  target,
  answer,
  close,
  sent,
}: {
  target: Source;
  answer: string;
  close: () => void;
  sent: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [body, edit] = useState(answer);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const limit = 10000;
  const tooLong = new TextEncoder().encode(body.trim()).length > limit;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function submit() {
    if (pending || tooLong || !body.trim()) return;
    const live = sourceSnapshot()?.().find((row) => row.id === target.id);
    if (!live?.send || live.name !== target.name || live.owner !== target.owner)
      return setError('Người nhận hoặc tài khoản đã thay đổi. Hãy chọn lại.');
    setPending(true);
    try {
      if (await live.send(body.trim())) {
        sent();
        return;
      }
    } catch {
      /* Preserve the draft for review. */
    }
    setError('Chưa xác nhận được việc gửi. Kiểm tra hội thoại trước khi thử lại.');
    setPending(false);
  }
  return (
    <dialog
      className="w-[min(500px,92vw)] rounded-[20px] border border-(--line) bg-(--surface) p-[22px] text-(--ink) backdrop:bg-[#0005]"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h3 className="m-0 wrap-anywhere">
        Gửi {target.group ? 'vào nhóm' : 'cho'} {target.name}
      </h3>
      <p className="mt-1.5 mb-3.5 text-sm text-(--muted)">{target.owner}</p>
      <textarea
        className="h-[min(200px,40vh)] w-full resize-y rounded-xl border border-(--line) bg-(--soft) p-3 leading-normal text-inherit"
        aria-label="Nội dung gửi"
        value={body}
        disabled={pending}
        onChange={(event) => edit(event.target.value)}
      />
      {(error || tooLong) && (
        <p role="alert" className="mt-1.5 mb-3.5 px-3.5 text-sm text-[#d54646]">
          {tooLong ? 'Nội dung quá dài.' : error}
        </p>
      )}
      <footer className="mt-3.5 flex justify-end gap-2.5">
        <button className={draftButton + ' bg-(--soft)'} disabled={pending} onClick={close}>
          Hủy
        </button>
        <button
          className={draftButton + ' bg-(--blue) text-white'}
          disabled={pending || tooLong || !body.trim()}
          onClick={submit}
        >
          {pending ? 'Đang gửi…' : 'Xác nhận gửi'}
        </button>
      </footer>
    </dialog>
  );
}
