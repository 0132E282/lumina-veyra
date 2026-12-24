import { ui } from '@/components/ui';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useId, useState } from 'react';

export function FacebookPagePublisher({ message }: { message: string }) {
  const [pageId, setPageId] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  async function publish() {
    if (!window.confirm('Đăng nội dung hiện tại lên Facebook Page này?')) return;
    setBusy(true);
    setStatus('');
    try {
      const id = await invoke<string>('facebook_publish_page', { pageId, token, message });
      setToken('');
      setStatus(`Facebook đã nhận bài đăng: ${id}`);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-(--line) bg-(--raised) p-3.5 dark:bg-(--surface)"
      aria-label="Đăng Facebook Page"
    >
      <h2 className="m-0 text-[15px]">Đăng lên Facebook Page</h2>
      <p className={ui.hint}>
        Chỉ hỗ trợ bài viết văn bản trên Page. Cần Page access token có quyền đăng; token chỉ dùng cho lần này.
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 [&_input]:box-border [&_input]:min-h-9.5 [&_input]:rounded-lg [&_input]:border [&_input]:border-(--line) [&_input]:bg-(--surface) [&_input]:px-3 [&_input]:text-sm [&_input]:font-normal [&_input]:text-(--ink) [&_label]:flex [&_label]:flex-col [&_label]:gap-1.5 [&_label]:text-[13px] [&_label]:font-semibold [&_label]:text-(--muted) dark:[&_input]:bg-(--raised)">
        <label htmlFor={`${fieldId}-page`}>
          ID Page
          <input
            id={`${fieldId}-page`}
            value={pageId}
            onChange={(event) => setPageId(event.target.value)}
            inputMode="numeric"
          />
        </label>
        <label htmlFor={`${fieldId}-token`}>
          Page access token
          <input
            id={`${fieldId}-token`}
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          className={`${ui.button} ${ui.btnPrimaryTone} ${ui.buttonBlock}`}
          disabled={!isTauri() || busy || !message.trim() || !pageId.trim() || !token.trim()}
          onClick={() => void publish()}
        >
          {busy ? 'Đang gửi…' : 'Đăng lên Page'}
        </button>
      </div>
      {!isTauri() && <p className={ui.hint}>Đăng qua API yêu cầu ứng dụng desktop.</p>}
      <p className="m-0 min-h-[1em] text-[13px] text-(--muted)" role="status">
        {status}
      </p>
    </section>
  );
}
