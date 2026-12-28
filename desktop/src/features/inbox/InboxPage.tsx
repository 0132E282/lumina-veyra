// Props-only unified inbox view. Rows and coverage come from backend DTOs (core::inbox); this
// component never calls a provider, never invents unread counts and never hides unavailable accounts.

export interface InboxRowView {
  id: string;
  accountId: string;
  subject: string | null;
  lastActivityAt: number | null;
  /** null = undetermined; shown as "?" not 0. */
  unreadCount: number | null;
}

export interface CoverageView {
  accountId: string;
  accountState: string;
  stale: boolean;
  partialHistory: boolean;
  unavailable: boolean;
}

export function InboxPage({
  rows,
  coverage,
  onSelect,
  onLoadMore,
  hasMore,
}: {
  rows: InboxRowView[];
  coverage: CoverageView[];
  onSelect: (id: string) => void;
  onLoadMore?: () => void;
  hasMore: boolean;
}) {
  return (
    <section aria-label="Hộp thư hợp nhất">
      {coverage
        .filter((coverageView) => coverageView.unavailable || coverageView.stale || coverageView.partialHistory)
        .map((coverageView) => (
          <p key={coverageView.accountId} role="status">
            {coverageView.accountId}:{' '}
            {coverageView.unavailable
              ? `không khả dụng (${coverageView.accountState})`
              : coverageView.stale
                ? 'dữ liệu có thể đã cũ'
                : 'đang tải lịch sử, có thể thiếu thư cũ'}
          </p>
        ))}
      {rows.length === 0 ? (
        <p>Chưa có hội thoại. Hộp thư chỉ hiển thị dữ liệu đã đồng bộ từ tài khoản thật.</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => onSelect(row.id)}>
                {row.subject ?? '(không có tiêu đề)'} · chưa đọc: {row.unreadCount === null ? '?' : row.unreadCount}
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasMore && onLoadMore ? (
        <button type="button" onClick={onLoadMore}>
          Tải thêm
        </button>
      ) : null}
    </section>
  );
}
