import { mailCall } from '@/features/mail/mailStore';
import { useEffect, useState } from 'react';
import { fieldLabel } from './styles';

/** Tài khoản mail đã kết nối; `value` là danh sách được chọn, rỗng nghĩa là tất cả. */
export function AccountList({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const [accounts, setAccounts] = useState<string[] | null>(null);
  useEffect(() => {
    void mailCall<{ email: string }[]>('mail_accounts')
      .then((list) => setAccounts(list.map((account) => account.email)))
      .catch(() => setAccounts([]));
  }, []);

  const saved = value ? value.split(', ') : [];
  // Tài khoản đã ngắt vẫn hiện để bỏ chọn được.
  const options = [...new Set([...(accounts ?? []), ...saved])];
  const picked = saved.length ? saved : options;
  return (
    <fieldset className="m-0 grid gap-2 border-0 p-0 md:col-span-2">
      <legend className={`${fieldLabel} mb-1.5 p-0`}>{label}</legend>
      {!options.length && (
        <p className="m-0 text-sm text-(--muted)">
          {accounts ? 'Chưa kết nối tài khoản mail nào (Cài đặt → Mail).' : 'Đang tải…'}
        </p>
      )}
      {options.map((email) => (
        <label key={email} className="flex items-center gap-2 rounded-lg border border-(--line) px-3 py-2 text-sm">
          <input
            type="checkbox"
            checked={picked.includes(email)}
            disabled={picked.length === 1 && picked[0] === email}
            onChange={(event) => {
              const next = options.filter((o) => (o === email ? event.target.checked : picked.includes(o)));
              onChange(next.length === options.length ? '' : next.join(', '));
            }}
          />
          <span className="[overflow-wrap:anywhere]">{email}</span>
        </label>
      ))}
    </fieldset>
  );
}
