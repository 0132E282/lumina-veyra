import { shareContent } from '@/features/inbox/share';
import { useEffect, useRef, useState } from 'react';
import { copyImage, saveImage } from '@/features/inbox/clipboard';

// A chat picture that opens in a large popup on click, with download and copy.
export function ClickableImage({ src, alt, className, onError }: { src: string; alt: string; className?: string; onError?: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); }, [open]);
  const close = () => { dialog.current?.close(); setOpen(false); setNote(''); };
  const run = (action: () => Promise<void>, done: string) => { setNote(''); void action().then(() => setNote(done), () => setNote('Không thực hiện được.')); };
  return <>
    <img className={(className ? className + ' ' : '') + 'clickable-image'} src={src} alt={alt} role="button" tabIndex={0} title="Bấm để xem ảnh" onError={onError}
      onClick={() => setOpen(true)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(true); } }} />
    {open && <dialog ref={dialog} className="image-viewer" aria-label="Xem ảnh" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <img src={src} alt={alt} />
      <div className="image-viewer-bar">
        <button type="button" onClick={() => run(() => saveImage(src), 'Đã tải ảnh về.')}>Tải về</button>
        <button type="button" onClick={() => run(() => copyImage(src), 'Đã copy ảnh.')}>Copy ảnh</button>
        <button type="button" onClick={() => void shareContent({ src }).then(setNote)}>Chia sẻ</button>
        <button type="button" onClick={close}>Đóng</button>
        {note && <span role="status">{note}</span>}
      </div>
    </dialog>}
  </>;
}
