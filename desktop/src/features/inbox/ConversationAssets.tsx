import { Icon, type IconName } from '@/components/Icon';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { ClickableImage } from '@/features/inbox/ClickableImage';
import { shareContent } from '@/features/inbox/share';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const fileBox =
  'flex max-w-[360px] items-center gap-3 border-0 bg-transparent p-0 text-[#1d2939] dark:bg-(--surface) dark:text-(--ink) group-data-[media]/row:bg-transparent!';
const fileInfo =
  'grid min-w-0 flex-1 gap-[3px] group-data-[media]/row:hidden group-data-[assets]/assets:grid-cols-[minmax(0,1fr)] [&_strong]:text-sm [&_strong]:font-bold [&_strong]:[overflow-wrap:anywhere] [&_small]:text-xs [&_small]:text-[#667085] group-data-[assets]/assets:[&_strong]:line-clamp-2 group-data-[assets]/assets:[&_strong]:text-[13px] group-data-[assets]/assets:[&_strong]:leading-[1.45] group-data-[assets]/assets:[&_strong]:font-medium';
const fileAction =
  'grid size-8 flex-none cursor-pointer place-items-center rounded-md border border-[#d0d5dd] bg-white text-xs text-[#101828] hover:enabled:bg-[#f2f4f7] disabled:cursor-not-allowed disabled:text-[#98a2b3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0068ff] group-data-[media]/row:hidden [&_svg]:rotate-180';
const fileReady = 'text-[#067647]';
const filePreview =
  'size-[84px] rounded-md object-cover group-data-[media]/row:block group-data-[media]/row:h-auto group-data-[media]/row:max-h-[420px] group-data-[media]/row:w-auto group-data-[media]/row:max-w-[min(320px,46vw)] group-data-[media]/row:rounded-lg group-data-[media]/row:border group-data-[media]/row:border-[rgb(16_24_40/8%)] group-data-[media]/row:shadow-[0_1px_3px_rgb(16_24_40/15%)] group-data-[captioned]/row:w-full! group-data-[captioned]/row:max-w-full! group-data-[captioned]/row:max-h-none! group-data-[captioned]/row:self-center group-data-[captioned]/row:object-contain group-data-[captioned]/row:rounded-none group-data-[captioned]/row:border-0 group-data-[captioned]/row:shadow-none';
export type ChatAttachment = {
  kind: 'image' | 'file';
  filename: string;
  size: number | null;
  available: boolean;
  preview?: string;
  previewStatus?: 'loading' | 'error' | 'ready';
  /** A bounded preview already read from a local file; never persisted here. */
  textPreview?: { lines: string[]; truncated: boolean };
};
export type SharedAssetItem = { key: string; content: ReactNode };
const FILE_TYPES: [RegExp, string, string][] = [
  [/\.(pptx?|key)$/i, 'P', '#d35230'],
  [/\.(xlsx?|csv)$/i, 'X', '#1d7a46'],
  [/\.(docx?|rtf)$/i, 'W', '#2b579a'],
  [/\.pdf$/i, 'PDF', '#e5322d'],
  [/\.(zip|rar|7z|tar|gz)$/i, 'ZIP', '#6d3fc0'],
  [/\.(mp4|mov|mkv|webm|avi)$/i, '▶', '#6d3fc0'],
  [/\.(mp3|wav|m4a|ogg)$/i, '♪', '#0e7c86'],
  [/\.txt$/i, 'TXT', '#667085'],
];
// Coloured document badge chosen by extension so a file is recognisable at a glance.
export function FileTypeBadge({ name, compact = false }: { name: string; compact?: boolean }) {
  const size = compact ? 'h-[34px] w-7 text-[11px]' : 'h-11 w-9 text-xs';
  const known = FILE_TYPES.find(([pattern]) => pattern.test(name));
  if (!known)
    return (
      <span
        className={
          "relative grid flex-none place-items-center rounded-[6px_12px_6px_6px] border border-[#d6e4ff] bg-[#eff6ff] font-bold text-[#175cd3] after:absolute after:top-0 after:right-0 after:size-3 after:rounded-bl-md after:bg-[#d6e4ff] after:content-[''] " +
          size
        }
        aria-hidden="true"
      >
        <Icon name="file" size={20} />
      </span>
    );
  return (
    <span
      className={
        "relative grid flex-none place-items-center rounded-[6px_12px_6px_6px] font-bold text-white after:absolute after:top-0 after:right-0 after:size-3 after:rounded-bl-md after:bg-white/35 after:content-[''] " +
        size
      }
      style={{ background: known[2] }}
      aria-hidden="true"
    >
      <span>{known[1]}</span>
    </span>
  );
}
export const isVideoName = (name: string) => /\.(mp4|mov|webm|m4v)$/i.test(name);

// Video attachment: a dark frame with a play button; the file is fetched only when the user presses play.
export function ChatHistoryVideo({
  item,
  load,
  onDownload,
}: {
  item: ChatAttachment;
  load: () => Promise<string>;
  onDownload: () => Promise<void>;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [src, setSrc] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  async function play() {
    setState('loading');
    try {
      const url = await load();
      urlRef.current = url;
      setSrc(url);
      setState('ready');
    } catch {
      setState('error');
    }
  }
  const size =
    item.size == null
      ? ''
      : item.size < 1048576
        ? `${(item.size / 1024).toFixed(1)} KB`
        : `${(item.size / 1048576).toFixed(1)} MB`;
  function renderVideoDetails() {
    return (
      <div className={fileBox + ' min-w-0'}>
        <FileTypeBadge name={item.filename} />
        <div className={fileInfo}>
          <strong title={item.filename}>{item.filename}</strong>
          <small>
            {size}
            {item.available && <span className={fileReady}> · ✓ Sẵn sàng phát</span>}
          </small>
          {!item.available && <small>Video chưa thể tải an toàn trong phiên này.</small>}
          {state === 'error' && <small role="alert">Không phát được video. Hãy thử tải về.</small>}
        </div>
        {src && (
          <button
            type="button"
            className={fileAction}
            aria-label="Chia sẻ video"
            title="Chia sẻ video"
            onClick={() => {
              void shareContent({ src, name: item.filename, download: onDownload }).then((note) => {
                if (note) showChatNotice(note);
              });
            }}
          >
            <Icon name="plane" size={16} />
          </button>
        )}
        <button
          type="button"
          className={fileAction}
          aria-label="Tải về"
          title="Tải về"
          disabled={!item.available}
          onClick={() => void onDownload().catch(() => setState('error'))}
        >
          <Icon name="upload" size={16} />
        </button>
      </div>
    );
  }
  return (
    <div className="grid w-[min(360px,100%)] gap-2.5">
      <div className="relative grid aspect-video place-items-center overflow-hidden rounded-lg bg-[#101828] [&_video]:size-full [&_video]:bg-black">
        {src ? (
          <video src={src} controls autoPlay playsInline onError={() => setState('error')} />
        ) : (
          <button
            type="button"
            className="grid size-12 cursor-pointer place-items-center rounded-full border-0 bg-[rgb(102_112_133/70%)] text-xl text-white hover:enabled:bg-[rgb(102_112_133/90%)] disabled:cursor-wait disabled:opacity-70"
            aria-label="Phát video"
            disabled={!item.available || state === 'loading'}
            onClick={() => void play()}
          >
            {state === 'loading' ? (
              <span
                className="size-5 animate-[chat-video-spin_.8s_linear_infinite] rounded-full border-2 border-white/40 border-t-white"
                aria-hidden="true"
              />
            ) : (
              <span aria-hidden="true">▶</span>
            )}
          </button>
        )}
      </div>
      {renderVideoDetails()}
    </div>
  );
}
export function formatAttachmentSize(size: number | null) {
  if (size == null) return 'Kích thước chưa rõ';
  if (size < 1024) return `${size} B`;
  if (size < 1048576) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

export function ChatHistoryFile({ item, onDownload }: { item: ChatAttachment; onDownload: () => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [badImage, setBadImage] = useState(false);
  async function download() {
    setState('loading');
    try {
      await onDownload();
      setState('idle');
    } catch {
      setState('error');
    }
  }
  const size = formatAttachmentSize(item.size);
  function renderFileDetails() {
    return (
      <div className={fileInfo}>
        <strong title={item.filename}>{item.filename}</strong>
        <small>
          {size}
          {item.available && <span className={fileReady}> · ✓ Sẵn sàng tải</span>}
        </small>
        {item.kind === 'image' && item.previewStatus === 'loading' && <small>Đang tải ảnh xem trước…</small>}
        {item.kind === 'image' && item.previewStatus === 'error' && <small>Không có bản xem trước.</small>}
        {!item.available && <small>Tệp chưa thể tải an toàn trong phiên này.</small>}
        {state === 'error' && <small role="alert">Không tải được tệp. Hãy thử lại.</small>}
      </div>
    );
  }
  return (
    <div
      className={
        fileBox +
        ' min-w-[260px] group-data-[assets]/assets:min-w-0 group-data-[captioned]/row:w-full group-data-[captioned]/row:max-w-full group-data-[captioned]/row:min-w-0'
      }
    >
      {item.kind === 'image' && item.preview && !badImage ? (
        <ClickableImage
          className={filePreview}
          src={item.preview}
          alt="Ảnh nhận từ Zalo"
          onError={() => setBadImage(true)}
        />
      ) : (
        <FileTypeBadge name={item.kind === 'image' ? 'image.png' : item.filename} />
      )}
      {renderFileDetails()}
      <button
        type="button"
        className={fileAction}
        aria-label="Tải về"
        title={state === 'loading' ? 'Đang tải…' : 'Tải về'}
        disabled={!item.available || state === 'loading'}
        onClick={() => void download()}
      >
        <Icon name="upload" size={16} />
      </button>
    </div>
  );
}
const outline =
  'focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#0068ff]';
const row =
  'flex min-w-0 items-center gap-[9px] text-[13px] leading-normal [overflow-wrap:anywhere] text-(--ink) [&>span:last-child]:line-clamp-2 [&>span:last-child]:min-w-0 [&>span:last-child]:text-[13px] [&>span:last-child]:leading-[1.45] [&>span:last-child]:font-medium [&>span:last-child]:whitespace-normal [&>span:last-child]:[overflow-wrap:anywhere] [&_small]:block [&_small]:overflow-hidden [&_small]:text-xs [&_small]:text-ellipsis [&_small]:whitespace-nowrap [&_small]:text-(--blue)';

type SectionProps = {
  title: string;
  icon: IconName;
  items: SharedAssetItem[];
  empty: string;
  note?: string;
  grid?: boolean;
};
function AssetSection({ title, icon, items, empty, note, grid = false }: SectionProps) {
  const [open, setOpen] = useState<boolean>();
  const [showAll, setShowAll] = useState(false);
  const limit = grid ? 6 : 3;
  const shown = showAll ? items : items.slice(0, limit);
  function renderPageToggle() {
    return (
      items.length > limit && (
        <button
          type="button"
          className={
            'mt-3 w-full cursor-pointer rounded-lg border-0 bg-(--raised) p-[9px] text-[13px]! font-semibold text-(--ink)! ' +
            outline
          }
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Thu gọn' : `Xem tất cả (${items.length})`}
        </button>
      )
    );
  }
  return (
    <details
      className="border-t border-(--line) py-[7px]"
      open={open ?? items.length > 0}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        className={
          'flex min-h-9 cursor-pointer list-none items-center justify-between gap-1.5 rounded-md px-1 py-0.5 text-sm font-semibold text-(--ink) hover:text-(--blue) dark:hover:bg-(--raised) [&::-webkit-details-marker]:hidden [&>span]:flex [&>span]:items-center [&>span]:gap-[9px] ' +
          outline
        }
      >
        <span>
          <Icon name={icon} size={18} />
          {title}
        </span>
        <small className="ml-auto text-xs font-medium text-(--muted) tabular-nums">{items.length}</small>
        <Icon
          className="text-(--muted) transition-[rotate] duration-[160ms] motion-reduce:transition-none [details:not([open])_&]:-rotate-90"
          name="chevron"
          size={16}
        />
      </summary>
      <div className="pt-[5px] pb-2">
        {shown.length ? (
          <ul
            className={'m-0 grid list-none p-0 ' + (grid ? 'grid-cols-3 gap-1.5' : 'grid-cols-[minmax(0,1fr)] gap-2')}
          >
            {shown.map((item) => (
              <li {...(!grid && { className: 'min-w-0 rounded-[10px] border border-(--line) p-2' })} key={item.key}>
                {item.content}
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 rounded-[10px] bg-[#f9fafb] px-3 py-2.5 text-center text-[13px] leading-normal text-[#98a2b3] dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)">
            {empty}
          </p>
        )}
        {note && <p className="m-0 mt-2 text-xs leading-normal text-[#98a2b3]">{note}</p>}
        {renderPageToggle()}
      </div>
    </details>
  );
}
type Asset = { id: string; text: string; attachment?: ChatAttachment | null };
export function ConversationAssets({
  images,
  files,
  links,
  onDownload,
}: {
  images: Asset[];
  files: Asset[];
  links: string[];
  onDownload: (id: string) => Promise<void>;
}) {
  return (
    <div data-assets className="group/assets" aria-label="Nội dung chia sẻ trong phiên">
      <AssetSection
        title="Ảnh / video"
        icon="media"
        grid
        items={images.map((item) => ({
          key: item.id,
          content: (
            <div
              className="flex aspect-square min-h-0 min-w-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[10px] border border-(--line) bg-(--raised) p-2 text-[#667085] has-[>img]:p-0 [&_img]:size-full [&_img]:min-h-0 [&_img]:flex-1 [&_img]:object-cover [&_span]:w-full [&_span]:overflow-hidden [&_span]:text-center [&_span]:text-xs [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
              title={item.text}
            >
              {item.attachment?.preview ? (
                <ClickableImage src={item.attachment.preview} alt={item.text} />
              ) : (
                <>
                  <Icon name="media" size={22} />
                  <span>{item.text}</span>
                </>
              )}
            </div>
          ),
        }))}
        empty="Chưa có ảnh trong phiên."
      />
      <AssetSection
        title="File"
        icon="file"
        items={files.map((item) => ({
          key: item.id,
          content: item.attachment ? (
            <ChatHistoryFile item={item.attachment} onDownload={() => onDownload(item.id)} />
          ) : (
            <div className={row}>
              <FileTypeBadge name={item.text} />
              <span title={item.text}>{item.text}</span>
            </div>
          ),
        }))}
        empty="Chưa có tệp trong phiên."
      />
      <AssetSection
        title="Link"
        icon="content"
        items={links.map((url) => ({
          key: url,
          content: (
            <div className={row}>
              <span
                className="grid size-8 flex-none place-items-center rounded-lg bg-[#eff6ff] text-[#175cd3]"
                aria-hidden="true"
              >
                ↗
              </span>
              <span title={url}>
                {url}
                <small>{url.split('/')[2]}</small>
              </span>
            </div>
          ),
        }))}
        empty="Chưa có liên kết trong phiên."
      />
    </div>
  );
}
