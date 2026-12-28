// TikTok manual handoff. Shown whenever Direct Post eligibility is not verified (the default).
// The app exports metadata only; it never claims to have posted anything.
export function TikTokManualUpload({
  caption,
  hashtags,
  aspect,
  reason,
  onCopy,
}: {
  caption: string;
  hashtags: string[];
  aspect: string;
  reason: string;
  onCopy: (text: string) => void;
}) {
  const text = `caption: ${caption}\nhashtags: ${hashtags.map((text) => `#${text.replace(/^#/, '')}`).join(' ')}\naspect: ${aspect}`;
  return (
    <section aria-label="Đăng TikTok thủ công">
      <p role="status">Không thể đăng tự động: {reason}. Hãy tải video lên trong ứng dụng TikTok.</p>
      <pre>{text}</pre>
      <button type="button" onClick={() => onCopy(text)}>
        Sao chép metadata
      </button>
    </section>
  );
}
