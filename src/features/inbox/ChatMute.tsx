import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';
import { muteUntil, setMute } from '@/features/inbox/notification-settings';

const minutes = [15, 30, 60, 480, 1440];

export function ChatMute({ scope }: { scope: string }) {
  // Zalo's combined inbox prefixes other accounts' thread IDs with the owner.
  const [account, thread] = JSON.parse(scope) as [string, string];
  const prefix = account.slice(5) + ':';
  const key = account.startsWith('zalo:') && thread.startsWith(prefix)
    ? JSON.stringify([account, thread.slice(prefix.length)]) : scope;
  const dialog = useRef<HTMLDialogElement>(null);
  const [until, update] = useState(() => muteUntil(key));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const muted = until !== undefined;
  const title = until === 0 ? 'Đã tắt đến khi bật lại' : until
    ? 'Đã tắt đến ' + new Date(until).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
    : 'Tắt thông báo';

  useEffect(() => {
    if (!until) return;
    let timer: number;
    function check() {
      clearTimeout(timer);
      const end = muteUntil(key);
      update(end);
      if (end) timer = window.setTimeout(check, Math.min(2147483647, end - Date.now()));
    }
    check();
    window.addEventListener('focus', check);
    return () => { clearTimeout(timer); window.removeEventListener('focus', check); };
  }, [key, until]);

  async function save(end?: number) {
    if (end !== undefined && end !== 0 && !(end > Date.now())) {
      setError('Hãy chọn thời điểm trong tương lai.');
      return;
    }
    setBusy(true);
    try {
      await setMute(key, end);
      update(muteUntil(key));
      dialog.current?.close();
    } catch { setError('Không lưu được cài đặt thông báo. Hãy thử lại.'); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" title={title} aria-label={muted ? 'Đang tắt thông báo' : title} aria-haspopup="dialog"
      className="chat-bell" data-muted={muted} onClick={() => { setError(''); dialog.current?.showModal(); }}>
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 21a2.5 2.5 0 0 0 4 0M12 2v1"/>
        <path d={muted ? 'M3 3l18 18M6 6c-1 2 0 7-3 11h14M10 3a6 6 0 0 1 8 6q0 3 1 5' : 'M6 9a6 6 0 1 1 12 0q0 5 3 8H3q3-3 3-8Z'}/>
      </svg>
    </button>
    {createPortal(<dialog ref={dialog} className="key-dialog chat-mute" aria-label="Thông báo hội thoại">
      <header><h2>Thông báo hội thoại</h2><button aria-label="Đóng" onClick={() => dialog.current?.close()}><Icon name="close" /></button></header>
      <p>{muted ? title : 'Tạm tắt thông báo tin mới trong Lumina'}</p>
      <fieldset disabled={busy}>
        {muted && <button className="button button-primary" onClick={() => void save()}>Bật lại thông báo</button>}
        <div className="mute-times">
          {minutes.map(m => <button key={m} onClick={() => void save(Date.now() + m * 60000)}>{m < 60 ? m + ' phút' : m / 60 + ' giờ'}</button>)}
          <button onClick={() => void save(0)}>Đến khi bật lại</button>
        </div>
        <form onSubmit={e => {
          e.preventDefault();
          const date = new Date(String(new FormData(e.currentTarget).get('end')));
          void save(date.getTime());
        }}>
          <label>Tùy chỉnh đến<input name="end" type="datetime-local" required /></label>
          <button className="button button-primary">Áp dụng</button>
        </form>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>, document.body)}
  </>;
}
