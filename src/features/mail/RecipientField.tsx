import { useState } from 'react';
import { looksLikeEmail } from '@/features/mail/mailProviders';

// Address box with chips: type or paste addresses separated by comma, semicolon, space or Enter.
export function RecipientField({ id, label, value, onChange, disabled }: { id: string; label: string; value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState<string[]>([]);
  function take(raw: string) {
    const parts = raw.split(/[\s,;]+/).map((part) => part.trim().replace(/^<|>$/g, '')).filter(Boolean);
    if (!parts.length) return;
    const good = parts.filter((part) => looksLikeEmail(part)).map((part) => part.toLowerCase());
    const wrong = parts.filter((part) => !looksLikeEmail(part));
    onChange(Array.from(new Set([...value, ...good])));
    setBad(wrong);
    setText('');
  }
  return <div className="recipient-field">
    <label htmlFor={id}>{label}</label>
    <div className="recipient-box">
      {value.map((address) => <span className="recipient-chip" key={address}>{address}<button type="button" aria-label={`Bỏ ${address}`} disabled={disabled} onClick={() => onChange(value.filter((a) => a !== address))}>×</button></span>)}
      <input id={id} value={text} disabled={disabled} autoComplete="off" spellCheck={false} placeholder={value.length ? '' : 'name@example.com'}
        onChange={(event) => { setText(event.target.value); setBad([]); }}
        onKeyDown={(event) => {
          if (['Enter', ',', ';', ' ', 'Tab'].includes(event.key) && text.trim()) { event.preventDefault(); take(text); }
          else if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => take(text)}
        onPaste={(event) => { const pasted = event.clipboardData.getData('text/plain'); if (/[\s,;]/.test(pasted.trim())) { event.preventDefault(); take(pasted); } }} />
    </div>
    {bad.length > 0 && <small className="recipient-error" role="alert">Địa chỉ không hợp lệ: {bad.join(', ')}</small>}
  </div>;
}
