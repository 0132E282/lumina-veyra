import { looksLikeEmail } from '@/features/mail/mailProviders';
import { useState } from 'react';

// Address box with chips: type or paste addresses separated by comma, semicolon, space or Enter.
/** Vỏ một trường thư (nhãn + ô nhập); dùng chung với ô Gửi từ và Tiêu đề trong form soạn thư. */
export const recipientField = 'grid min-w-0 gap-1 [&_label]:text-xs [&_label]:font-semibold [&_label]:text-[#475467]';

export function RecipientField({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState<string[]>([]);
  function take(raw: string) {
    const good: string[] = [];
    const wrong: string[] = [];
    for (const token of raw.split(/[\s,;]+/)) {
      const part = token.trim().replace(/^<|>$/g, '');
      if (!part) continue;
      if (looksLikeEmail(part)) good.push(part.toLowerCase());
      else wrong.push(part);
    }
    if (!good.length && !wrong.length) return;
    onChange(Array.from(new Set([...value, ...good])));
    setBad(wrong);
    setText('');
  }
  return (
    <div className={recipientField}>
      <label htmlFor={id}>{label}</label>
      <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-lg border border-[#d0d5dd] bg-white px-1.5 py-[3px] focus-within:border-[#2850e0] focus-within:shadow-[0_0_0_3px_rgba(40,80,224,.16)]">
        {value.map((address) => (
          <span
            className="inline-flex max-w-full items-center gap-1 rounded-full bg-[#eff6ff] py-0.5 pr-1 pl-2.5 text-[13px] text-[#175cd3]"
            key={address}
          >
            {address}
            <button
              type="button"
              className="grid size-[18px] cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-[15px]! leading-none! text-inherit! hover:bg-[#d1e9ff]"
              aria-label={`Bỏ ${address}`}
              disabled={disabled}
              onClick={() => onChange(value.filter((value) => value !== address))}
            >
              ×
            </button>
          </span>
        ))}
        <input
          className="box-border min-h-7 w-auto min-w-35 flex-1 border-0 bg-transparent px-1 text-sm! outline-none!"
          id={id}
          value={text}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder={value.length ? '' : 'name@example.com'}
          onChange={(event) => {
            setText(event.target.value);
            setBad([]);
          }}
          onKeyDown={(event) => {
            if (['Enter', ',', ';', ' ', 'Tab'].includes(event.key) && text.trim()) {
              event.preventDefault();
              take(text);
            } else if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => take(text)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text/plain');
            if (/[\s,;]/.test(pasted.trim())) {
              event.preventDefault();
              take(pasted);
            }
          }}
        />
      </div>
      {bad.length > 0 && (
        <small className="text-xs text-[#b42318]" role="alert">
          Địa chỉ không hợp lệ: {bad.join(', ')}
        </small>
      )}
    </div>
  );
}
