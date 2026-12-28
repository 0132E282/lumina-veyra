// Presentational accounts + capability view. Data must come from typed IPC (account_list /
// account_capabilities); this component never reads or shows credentials and is not yet
// routed or wired to a native command (those commands do not exist yet).

export type CapabilitySupport = 'available' | 'unsupported' | 'unverified';

export interface CapabilityView {
  capability: string;
  support: CapabilitySupport;
  reason?: string;
}

export interface AccountView {
  id: string;
  provider: string;
  displayName: string;
  state: string;
  capabilities: CapabilityView[];
}

const SUPPORT_LABEL: Record<CapabilitySupport, string> = {
  available: 'Khả dụng',
  unsupported: 'Không hỗ trợ',
  unverified: 'Chưa kiểm chứng',
};

export function AccountsPage({ accounts }: { accounts: AccountView[] }) {
  if (accounts.length === 0) {
    return (
      <p>
        Chưa kết nối tài khoản nào. Kết nối cần provider và thông tin đăng nhập thật; ứng dụng không tạo dữ liệu mẫu.
      </p>
    );
  }
  return (
    <section aria-label="Tài khoản">
      {accounts.map((account) => (
        <article key={account.id}>
          <h3>
            {account.displayName} · {account.provider}
          </h3>
          <p>Trạng thái: {account.state}</p>
          <ul>
            {account.capabilities.map((cap) => (
              <li key={cap.capability}>
                {cap.capability}: {SUPPORT_LABEL[cap.support]}
                {cap.support !== 'available' && cap.reason ? ` (${cap.reason})` : ''}
                {/* Actions for a capability stay disabled unless support === "available". */}
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
