import { toggle } from '@/features/inbox/AccountChatSettings';
import { saveThreadReadOnly, useThreadReadOnly } from '@/features/inbox/read-only';
import { useState } from 'react';

/** Per-conversation AI permission; the account must also allow AI writing. */
export function ThreadWriteToggle({ scope }: { scope: string; account: string }) {
  const threadReadOnly = useThreadReadOnly(scope);
  const [error, setError] = useState('');
  const canWrite = !threadReadOnly;
  return (
    <div className="border-t border-(--line) px-4 py-3 text-sm">
      <label className="flex items-center justify-between gap-3">
        Cho phép AI nhắn và trả lời
        <input
          className={toggle}
          type="checkbox"
          role="switch"
          checked={canWrite}
          onChange={(event) => {
            try {
              saveThreadReadOnly(scope, !event.target.checked);
              setError('');
            } catch {
              setError('Không lưu được quyền của hội thoại trên máy.');
            }
          }}
        />
      </label>
      <p className="mx-0 mt-1.5 mb-0 text-[13px] leading-normal text-(--muted)">
        Tắt quyền này để chặn AI tự gửi trong hội thoại. Bạn vẫn có thể trực tiếp nhắn tin.
      </p>
      {error && <p className="mx-0 mt-1.5 mb-0 text-[13px] text-[#dc4949] dark:text-[#ff9595]">{error}</p>}
    </div>
  );
}
