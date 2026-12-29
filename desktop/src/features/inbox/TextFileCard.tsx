import { Icon } from '@/components/Icon';
import { FileTypeBadge } from '@/features/inbox/ConversationAssets';
import { previewTextLines } from '@/features/inbox/txt-preview';
import { useEffect, useId, useRef, useState } from 'react';

/** File bytes are only requested after the user chooses to preview. */
export function TextFileCard({
  name,
  size,
  onLoad,
  onDownload,
  unavailableReason,
  initialPreview,
}: {
  name: string;
  size: string;
  unavailableReason?: string;
  initialPreview?: { lines: string[]; truncated: boolean };
  onLoad?: () => Promise<string>;
  onDownload?: () => Promise<void>;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>(initialPreview ? 'ready' : 'idle');
  const [preview, setPreview] = useState<{ lines: string[]; truncated: boolean } | null>(initialPreview ?? null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const alive = useRef(true);
  const id = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function load() {
    if (!onLoad || state === 'loading') return;
    setState('loading');
    setError('');
    try {
      const result = previewTextLines(await onLoad());
      if (alive.current) {
        setPreview(result);
        setState('ready');
      }
    } catch (reason) {
      if (alive.current) {
        const message = reason instanceof Error ? reason.message : '';
        const known = [
          'Tệp vượt giới hạn xem trước 1 MB.',
          'Tệp vượt giới hạn dung lượng.',
          'Tệp không phải văn bản UTF-8 hợp lệ.',
          'Tệp không phải TXT.',
          'Tài khoản Zalo đã thay đổi.',
          'Chưa xác định tài khoản Zalo.',
          'Zalo chưa kết nối.',
        ];
        setError(known.includes(message) ? message : 'Không xem được tệp. Hãy thử lại.');
        setState('error');
      }
    }
  }
  async function download() {
    if (!onDownload || downloading) return;
    setDownloading(true);
    setError('');
    try {
      await onDownload();
    } catch {
      if (alive.current) setError('Không tải được tệp. Hãy thử lại.');
    } finally {
      if (alive.current) setDownloading(false);
    }
  }
  function renderPreview() {
    return (
      <div
        id={id}
        className="max-h-[220px] min-w-0 overflow-auto border-b border-[#e4e7ec] bg-[#f9fafb] dark:border-(--line) dark:bg-(--surface)"
      >
        {preview && state === 'ready' ? (
          <>
            <ol
              className="m-0 grid min-w-max list-none gap-0 p-2 font-mono text-xs leading-5"
              aria-label="Nội dung xem trước"
            >
              {preview.lines.map((line, index) => (
                <li key={index} className="grid grid-cols-[2.25rem_1fr] gap-2">
                  <span aria-hidden="true" className="select-none text-right text-[#667085] dark:text-(--muted)">
                    {index + 1}
                  </span>
                  <code className="whitespace-pre text-inherit">{line || ' '}</code>
                </li>
              ))}
            </ol>
            {preview.truncated && (
              <p className="m-0 px-3 pb-2 text-xs text-[#667085] dark:text-(--muted)">
                Nội dung xem trước đã được rút gọn.
              </p>
            )}
          </>
        ) : (
          <p className="m-0 px-3 py-2 text-xs text-[#667085] dark:text-(--muted)">
            {state === 'loading'
              ? 'Đang tải nội dung…'
              : onLoad
                ? 'Bấm xem để tải nội dung văn bản.'
                : unavailableReason || 'Chưa có nội dung để xem trước.'}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="grid w-[min(360px,100%)] min-w-0 overflow-hidden rounded-xl border border-[#d0d5dd] bg-white text-[#1d2939] dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)">
      {renderPreview()}
      <div className="flex min-w-0 items-center gap-2.5 px-3 py-2">
        <FileTypeBadge name={name} compact />
        <span className="grid min-w-0 flex-1">
          <strong className="truncate text-sm" title={name}>
            {name}
          </strong>
          <small className="text-xs text-[#667085] dark:text-(--muted)">{size}</small>
        </span>
        {(onLoad || preview) && (
          <button
            type="button"
            className="cursor-pointer rounded-md border border-[#d0d5dd] bg-transparent px-2 py-1 text-xs font-semibold text-[#175cd3] hover:bg-[#eef4ff] focus-visible:outline-2 focus-visible:outline-[#2563eb] disabled:opacity-60 dark:border-(--line) dark:text-(--blue) dark:hover:bg-(--soft)"
            aria-controls={id}
            aria-expanded={state === 'ready'}
            disabled={state === 'loading'}
            onClick={() => (state === 'ready' ? setState('idle') : preview ? setState('ready') : void load())}
          >
            {{ ready: 'Ẩn', loading: 'Đang tải…', idle: 'Xem', error: 'Xem' }[state]}
          </button>
        )}
        {onDownload && (
          <button
            type="button"
            className="grid size-8 cursor-pointer place-items-center rounded-md border border-[#d0d5dd] bg-transparent text-[#344054] focus-visible:outline-2 focus-visible:outline-[#2563eb] disabled:opacity-60 dark:border-(--line) dark:text-(--ink) [&_svg]:rotate-180"
            aria-label={`Tải về ${name}`}
            title="Tải về"
            disabled={downloading}
            onClick={() => void download()}
          >
            <Icon name="upload" size={16} />
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="m-0 px-3 pb-2 text-xs text-[#b42318] dark:text-[#ff8b8b]">
          {error}
        </p>
      )}
    </div>
  );
}
