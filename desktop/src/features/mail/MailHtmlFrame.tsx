import { buildMailSrcdoc, safeExternalUrl, sanitizeMailHtml } from '@/features/mail/mail-document';
import { allowRemoteImagesFrom, remoteImagesAllowed } from '@/features/mail/mail-image-policy';
import { mailCall } from '@/features/mail/mailStore';
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useMemo, useRef, useState } from 'react';

function openLink(raw: string | null) {
  const url = raw ? safeExternalUrl(raw) : null;
  if (!url) return;
  if (isTauri()) void mailCall('mail_open_link', { url }).catch(() => undefined);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

// Renders one received HTML mail like a mail client: inside a sandboxed iframe, so the mail's own CSS/layout works and
// cannot leak into (or be overridden by) the app. Isolation:
//  - sandbox="allow-same-origin" only: NO allow-scripts (nothing in the mail can run), no forms, popups or top navigation.
//  - same-origin is required only so this component (the parent) can measure the height and catch link clicks; with
//    scripts disabled by the sandbox, the CSP (script-src 'none', default-src 'none') and the sanitizer, the mail
//    has no way to use that origin. A fully opaque origin would make height/link handling impossible without scripts.
//  - remote images: blocked by default (privacy); the bar below offers loading them once, or always for this sender
//    (stored only on this device, per mail account + sender address).
export function MailHtmlFrame({ html, account, sender }: { html: string; account: string; sender: string }) {
  const [always, setAlways] = useState(() => remoteImagesAllowed(account, sender));
  const [once, setOnce] = useState(false);
  useEffect(() => {
    setAlways(remoteImagesAllowed(account, sender));
    setOnce(false);
  }, [account, sender, html]);
  const allow = always || once;
  const doc = useMemo(() => sanitizeMailHtml(html, { allowRemoteImages: allow }), [html, allow]);
  const srcDoc = useMemo(() => buildMailSrcdoc(doc.html, allow), [doc.html, allow]);
  const frame = useRef<HTMLIFrameElement>(null);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const attach = () => {
    cleanup.current?.();
    const el = frame.current;
    const document = el?.contentDocument;
    const host = el?.parentElement;
    const root = document?.querySelector<HTMLElement>('.lm-root');
    if (!el || !document || !host || !root) return;
    let last = '';
    const fit = () => {
      root.style.transform = 'none';
      root.style.width = '';
      const available = host.clientWidth;
      const needed = Math.max(root.scrollWidth, document.documentElement.scrollWidth);
      const scale = available > 0 && needed > available + 1 ? available / needed : 1;
      if (scale < 1) {
        root.style.width = `${needed}px`;
        root.style.transform = `scale(${scale})`;
      }
      const height = Math.ceil(root.getBoundingClientRect().height);
      const key = `${available}:${needed}:${height}`;
      if (key !== last) {
        last = key;
        el.style.height = `${height}px`;
      }
    };
    const onClick = (event: Event) => {
      const target = event.target as Element | null;
      const link = target?.closest?.('a[href]');
      if (!link) return;
      event.preventDefault();
      openLink(link.getAttribute('href'));
    };
    document.addEventListener('click', onClick);
    const observer = new ResizeObserver(fit);
    observer.observe(root);
    observer.observe(host);
    document.querySelectorAll('img').forEach((img) => img.addEventListener('load', fit));
    fit();
    cleanup.current = () => {
      observer.disconnect();
      document.removeEventListener('click', onClick);
    };
  };

  return (
    <div>
      {doc.remoteImages > 0 && !allow && (
        <div
          className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[#fedf89] bg-[#fffaeb] px-3 py-2 text-[13px] text-[#93370d] dark:border-[#7a5a14] dark:bg-[#2b2410] dark:text-[#fedf89] [&_button]:cursor-pointer [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-[13px]! [&_button]:font-semibold [&_button]:text-[#175cd3]! [&_button]:hover:underline dark:[&_button]:text-[#84adff]!"
          role="status"
        >
          <span>Đã chặn ảnh từ xa để bảo vệ quyền riêng tư</span>
          <button type="button" onClick={() => setOnce(true)}>
            Tải ảnh
          </button>
          {sender && (
            <button
              type="button"
              title="Chỉ lưu trên máy này, theo tài khoản thư và địa chỉ người gửi; không thay đổi thư trên máy chủ."
              onClick={() => {
                allowRemoteImagesFrom(account, sender);
                setAlways(true);
              }}
            >
              Luôn tải ảnh từ người gửi này
            </button>
          )}
        </div>
      )}
      <div className="overflow-hidden rounded-lg bg-white">
        <iframe
          ref={frame}
          className="block h-10 w-full border-0 bg-white [color-scheme:light]"
          title="Nội dung thư"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          onLoad={attach}
        />
      </div>
    </div>
  );
}
