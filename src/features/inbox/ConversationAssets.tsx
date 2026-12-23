import { shareContent } from '@/features/inbox/share';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ClickableImage } from '@/features/inbox/ClickableImage';
import { Icon, type IconName } from '@/components/Icon';

export type ChatAttachment = { kind: 'image' | 'file'; filename: string; size: number | null; available: boolean; preview?: string; previewStatus?: 'loading' | 'error' | 'ready' };
export type SharedAssetItem = { key: string; content: ReactNode };
const FILE_TYPES: [RegExp, string, string][] = [
  [/\.(pptx?|key)$/i, 'P', '#d35230'], [/\.(xlsx?|csv)$/i, 'X', '#1d7a46'], [/\.(docx?|rtf)$/i, 'W', '#2b579a'], [/\.pdf$/i, 'PDF', '#e5322d'],
  [/\.(zip|rar|7z|tar|gz)$/i, 'ZIP', '#6d3fc0'], [/\.(mp4|mov|mkv|webm|avi)$/i, '▶', '#6d3fc0'], [/\.(mp3|wav|m4a|ogg)$/i, '♪', '#0e7c86'], [/\.txt$/i, 'TXT', '#667085'],
];
// Coloured document badge chosen by extension so a file is recognisable at a glance.
export function FileTypeBadge({ name }: { name: string }) {
  const known = FILE_TYPES.find(([pattern]) => pattern.test(name));
  if (!known) return <span className="file-type-badge file-type-badge-generic" aria-hidden="true"><Icon name="file" size={20} /></span>;
  return <span className="file-type-badge" style={{ background: known[2] }} aria-hidden="true"><span>{known[1]}</span></span>;
}
export const isVideoName = (name: string) => /\.(mp4|mov|webm|m4v)$/i.test(name);

// Video attachment: a dark frame with a play button; the file is fetched only when the user presses play.
export function ChatHistoryVideo({ item, load, onDownload }: { item: ChatAttachment; load: () => Promise<string>; onDownload: () => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [src, setSrc] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  async function play() {
    setState('loading');
    try { const url = await load(); urlRef.current = url; setSrc(url); setState('ready'); } catch { setState('error'); }
  }
  const size = item.size == null ? '' : item.size < 1048576 ? `${(item.size / 1024).toFixed(1)} KB` : `${(item.size / 1048576).toFixed(1)} MB`;
  return <div className="chat-history-video">
    <div className="chat-history-video-frame">
      {src ? <video src={src} controls autoPlay playsInline onError={() => setState('error')} /> : <button type="button" className="chat-history-video-play" aria-label="Phát video" disabled={!item.available || state === 'loading'} onClick={() => void play()}>{state === 'loading' ? <span className="chat-history-video-spinner" aria-hidden="true" /> : <span aria-hidden="true">▶</span>}</button>}
    </div>
    <div className="chat-history-file">
      <FileTypeBadge name={item.filename} />
      <div className="chat-history-file-info"><strong title={item.filename}>{item.filename}</strong><small>{size}{item.available && <span className="chat-history-file-ready"> · ✓ Sẵn sàng phát</span>}</small>{!item.available && <small>Video chưa thể tải an toàn trong phiên này.</small>}{state === 'error' && <small role="alert">Không phát được video. Hãy thử tải về.</small>}</div>
      {src && <button type="button" className="chat-history-file-download" aria-label="Chia sẻ video" title="Chia sẻ video" onClick={() => {
        void shareContent({ src, name: item.filename, download: onDownload }).then(note => { if (note) showChatNotice(note); });
      }}><Icon name="plane" size={16} /></button>}
      <button type="button" className="chat-history-file-download" aria-label="Tải về" title="Tải về" disabled={!item.available} onClick={() => void onDownload().catch(() => setState('error'))}><Icon name="upload" size={16} /></button>
    </div>
  </div>;
}
export function ChatHistoryFile({ item, onDownload }: { item: ChatAttachment; onDownload: () => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [badImage, setBadImage] = useState(false);
  async function download() { setState('loading'); try { await onDownload(); setState('idle'); } catch { setState('error'); } }
  const size = item.size == null ? 'Kích thước chưa rõ' : item.size < 1024 ? `${item.size} B` : item.size < 1048576 ? `${(item.size / 1024).toFixed(1)} KB` : `${(item.size / 1048576).toFixed(1)} MB`;
  return <div className="chat-history-file">
    {item.kind === 'image' && item.preview && !badImage ? <ClickableImage className="chat-history-file-preview" src={item.preview} alt="Ảnh nhận từ Zalo" onError={() => setBadImage(true)} /> : <FileTypeBadge name={item.kind === 'image' ? 'image.png' : item.filename} />}
    <div className="chat-history-file-info"><strong title={item.filename}>{item.filename}</strong><small>{size}{item.available && <span className="chat-history-file-ready"> · ✓ Sẵn sàng tải</span>}</small>{item.kind === 'image' && item.previewStatus === 'loading' && <small>Đang tải ảnh xem trước…</small>}{item.kind === 'image' && item.previewStatus === 'error' && <small>Không có bản xem trước.</small>}{!item.available && <small>Tệp chưa thể tải an toàn trong phiên này.</small>}{state === 'error' && <small role="alert">Không tải được tệp. Hãy thử lại.</small>}</div>
    <button type="button" className="chat-history-file-download" aria-label="Tải về" title={state === 'loading' ? 'Đang tải…' : 'Tải về'} disabled={!item.available || state === 'loading'} onClick={() => void download()}><Icon name="upload" size={16} /></button>
  </div>;
}
type SectionProps = { title: string; icon: IconName; items: SharedAssetItem[]; empty: string; note?: string; grid?: boolean };
function AssetSection({ title, icon, items, empty, note, grid = false }: SectionProps) {
  const [open, setOpen] = useState<boolean>();
  const [showAll, setShowAll] = useState(false);
  const limit = grid ? 6 : 3;
  const shown = showAll ? items : items.slice(0, limit);
  return <details className="conversation-assets-section" open={open ?? (items.length > 0)} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span><Icon name={icon} size={18} />{title}</span><small>{items.length}</small><Icon name="chevron" size={16} /></summary>
    <div className="conversation-assets-body">
      {shown.length ? <ul className={grid ? 'conversation-image-grid' : 'conversation-asset-list'}>{shown.map((item) => <li key={item.key}>{item.content}</li>)}</ul> : <p className="conversation-assets-empty">{empty}</p>}
      {note && <p className="conversation-assets-note">{note}</p>}
      {items.length > limit && <button type="button" className="conversation-assets-more" onClick={() => setShowAll((value) => !value)}>{showAll ? 'Thu gọn' : `Xem tất cả (${items.length})`}</button>}
    </div>
  </details>;
}
type Asset = { id: string; text: string; attachment?: ChatAttachment };
export function ConversationAssets({ images, files, links, onDownload }: { images: Asset[]; files: Asset[]; links: string[]; onDownload: (id: string) => Promise<void> }) {
  return <div className="conversation-assets" aria-label="Nội dung chia sẻ trong phiên">
    <AssetSection title="Ảnh / video" icon="media" grid items={images.map((item) => ({ key: item.id, content: <div className="conversation-image-tile" title={item.text}>{item.attachment?.preview ? <ClickableImage src={item.attachment.preview} alt={item.text} /> : <><Icon name="media" size={22} /><span>{item.text}</span></>}</div> }))} empty="Chưa có ảnh trong phiên." />
    <AssetSection title="File" icon="file" items={files.map((item) => ({ key: item.id, content: item.attachment ? <ChatHistoryFile item={item.attachment} onDownload={() => onDownload(item.id)} /> : <div className="conversation-asset-row"><FileTypeBadge name={item.text} /><span title={item.text}>{item.text}</span></div> }))} empty="Chưa có tệp trong phiên." />
    <AssetSection title="Link" icon="content" items={links.map((url) => ({ key: url, content: <div className="conversation-asset-row"><span className="conversation-asset-icon" aria-hidden="true">↗</span><span title={url}>{url}<small>{url.split('/')[2]}</small></span></div> }))} empty="Chưa có liên kết trong phiên." />
  </div>;
}
