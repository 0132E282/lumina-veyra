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
  width,
  height,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  /** Natural size when the channel provides it, so the row keeps its height before the picture loads. */
  width?: number;
  height?: number;
  onError?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [raw, setRaw] = useState(false);
  const blob = useMemo(() => objectUrlFor(src), [src]);
  // Đường dẫn blob có thể đã bị thu hồi (ảnh cũ bị loại khỏi bộ nhớ đệm): lỗi thì thử lại bằng nguồn gốc.
  const shown = raw ? src : blob;
  useEffect(() => {
    setLoaded(false);
    setRaw(false);
  }, [src]);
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
        className={
          (className ? className + ' ' : '') +
          (loaded ? '' : 'min-h-24 min-w-24 bg-[rgb(16_24_40/6%)] dark:bg-white/10 ') +
          'cursor-zoom-in outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)'
        }
        src={shown}
        alt={alt}
        width={width}
        height={height}
        style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
        decoding="async"
        onLoad={() => setLoaded(true)}
        role="button"
        tabIndex={0}
        title="Bấm để xem ảnh"
        onError={() => {
          if (!raw && blob !== src) setRaw(true);
          else onError?.();
        }}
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
          className="m-auto max-h-[92vh] w-fit min-w-[min(360px,80vw)] max-w-[min(92vw,1200px)] overflow-auto rounded-xl border-0 bg-[#101828] p-3 text-white backdrop:bg-[rgb(16_24_40/72%)] dark:bg-(--surface) dark:text-(--ink)"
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
            className="mx-auto block h-auto max-w-full rounded-lg"
            src={shown}
            alt={alt}
            decoding="async"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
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
