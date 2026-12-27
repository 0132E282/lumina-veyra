import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { loadLinkedInAccounts, useLinkedIn } from '@/features/linkedin/LinkedIn';
import { useEffect } from 'react';

export function LinkedInHandoff({ accountId, onChange }: { accountId: string; onChange: (id: string) => void }) {
  const { accounts, accountsLoaded, error } = useLinkedIn();
  useEffect(() => { void loadLinkedInAccounts(); }, []);
  const selected = accounts.find((account) => account.id === accountId);
  return <section className="grid gap-2" aria-label="Tài khoản đăng LinkedIn">
    <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Tài khoản LinkedIn
      <Select value={selected?.id ?? ''} onChange={(event) => onChange(event.target.value)} disabled={!accountsLoaded || accounts.length === 0}>
        <option value="">{!accountsLoaded ? 'Đang tải tài khoản…' : accounts.length ? 'Chọn tài khoản' : 'Chưa có tài khoản LinkedIn đã kết nối'}</option>
        {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
      </Select>
    </label>
    {error && <p role="alert" className={ui.settingsError}>{error}</p>}
    <p className={ui.hint}>Lựa chọn chỉ được ghi nhớ trong bản nháp; chưa gắn với phiên trình duyệt. Đăng thủ công và kiểm tra tài khoản trên LinkedIn trước khi đăng.</p>
  </section>;
}
