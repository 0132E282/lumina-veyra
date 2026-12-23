import { useEffect, useRef, useState } from 'react';
import { sourceSnapshot, type Source } from '@/features/inbox/ai-sources';

export function DraftReview({ target, answer, close, sent }: {
  target: Source; answer: string; close: () => void; sent: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [body, edit] = useState(answer);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const limit = 10000;
  const tooLong = new TextEncoder().encode(body.trim()).length > limit;
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function submit() {
    if (pending || tooLong || !body.trim()) return;
    const live = sourceSnapshot()?.().find(row => row.id === target.id);
    if (!live?.send || live.name !== target.name || live.owner !== target.owner)
      return setError('Người nhận hoặc tài khoản đã thay đổi. Hãy chọn lại.');
    setPending(true);
    try {
      if (await live.send(body.trim())) { sent(); return; }
    } catch { /* Preserve the draft for review. */ }
    setError('Chưa xác nhận được việc gửi. Kiểm tra hội thoại trước khi thử lại.');
    setPending(false);
  }
  return <dialog className="ai-connect draft-review" ref={dialog} onCancel={e => { e.preventDefault(); if (!pending) close(); }}>
    <h3>Gửi {target.group ? 'vào nhóm' : 'cho'} {target.name}</h3>
    <p>{target.owner}</p>
    <textarea aria-label="Nội dung gửi" value={body} disabled={pending} onChange={e => edit(e.target.value)} />
    {(error || tooLong) && <p role="alert">{tooLong ? 'Nội dung quá dài.' : error}</p>}
    <footer><button disabled={pending} onClick={close}>Hủy</button>
      <button disabled={pending || tooLong || !body.trim()} onClick={submit}>{pending ? 'Đang gửi…' : 'Xác nhận gửi'}</button>
    </footer>
  </dialog>;
}
