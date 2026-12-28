import { sanitizeEmailHtml } from '@/shared/safe-content';

// Reading pane. Email HTML is rebuilt by the allowlist sanitizer; remote images are blocked by default.
export function ConversationView({ subject, html, text }: { subject: string | null; html?: string; text?: string }) {
  const safe = html ? sanitizeEmailHtml(html) : null;
  return (
    <article aria-label="Nội dung hội thoại">
      <h2>{subject ?? '(không có tiêu đề)'}</h2>
      {safe ? (
        <>
          {safe.blockedImages > 0 ? <p role="status">Đã chặn {safe.blockedImages} ảnh từ xa.</p> : null}
          <div dangerouslySetInnerHTML={{ __html: safe.html }} />
        </>
      ) : (
        <p style={{ whiteSpace: 'pre-wrap' }}>{text ?? ''}</p>
      )}
    </article>
  );
}
