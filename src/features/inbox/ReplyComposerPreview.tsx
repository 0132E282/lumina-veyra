export function ReplyComposerPreview({ sender, text, onCancel }: { sender: string; text: string; onCancel: () => void }) {
  return <div className="reply-composer-preview"><div><strong><span aria-hidden="true">❞</span> Trả lời {sender}</strong><span>{text.slice(0, 120)}</span></div><button type="button" aria-label="Hủy trả lời" onClick={onCancel}>✕</button></div>;
}
