import { copyImage, saveImage } from '@/features/inbox/clipboard';
import { shareContent } from '@/features/inbox/share';
import { objectUrlFor } from '@/shared/data-url';
import { useEffect, useMemo, useRef, useState } from 'react';

const viewerButton =
  'min-h-9 cursor-pointer rounded-lg border border-[rgb(255_255_255/25%)] bg-[rgb(255_255_255/10%)] px-4 text-[14px]! text-white! hover:bg-[rgb(255_255_255/20%)]';

// A chat picture that opens in a large popup on click, with download and copy.
export function ClickableImage({
  src,
  alt,
  className,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  onError?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const shown = useMemo(() => objectUrlFor(src), [src]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  const close = () => {
    dialog.current?.close();
    setOpen(false);
    setNote('');
  };
  const run = (action: () => Promise<void>, done: string) => {
    setNote('');
    void action().then(
      () => setNote(done),
      () => setNote('Không thực hiện được.'),
    );
  };
  return (
    <>
      <img
        className={(className ? className + ' ' : '') + 'cursor-zoom-in'}
        src={shown}
        alt={alt}
        decoding="async"
        loading="lazy"
        role="button"
        tabIndex={0}
        title="Bấm để xem ảnh"
        onError={onError}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {open && (
        <dialog
          ref={dialog}
          className="max-h-[92vh] max-w-[min(92vw,1200px)] rounded-xl border-0 bg-[#101828] p-3 text-white backdrop:bg-[rgb(16_24_40/72%)] dark:bg-(--surface) dark:text-(--ink)"
          aria-label="Xem ảnh"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <img
            className="mx-auto block max-h-[calc(92vh-76px)] max-w-full rounded-lg object-contain"
            src={shown}
            alt={alt}
            decoding="async"
          />
          <div className="mt-2.5 flex items-center justify-center gap-2">
            <button type="button" className={viewerButton} onClick={() => run(() => saveImage(src), 'Đã tải ảnh về.')}>
              Tải về
            </button>
            <button type="button" className={viewerButton} onClick={() => run(() => copyImage(src), 'Đã copy ảnh.')}>
              Copy ảnh
            </button>
            <button type="button" className={viewerButton} onClick={() => void shareContent({ src }).then(setNote)}>
              Chia sẻ
            </button>
            <button type="button" className={viewerButton} onClick={close}>
              Đóng
            </button>
            {note && (
              <span className="text-[13px] text-[#d0d5dd]" role="status">
                {note}
              </span>
            )}
          </div>
        </dialog>
      )}
    </>
  );
}
