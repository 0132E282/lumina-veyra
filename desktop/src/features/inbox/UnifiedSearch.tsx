import { Icon } from '@/components/Icon';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import type { SearchResult } from '@/features/inbox/search-text';

export const LABELS: Record<SearchResult['channel'], string> = {
  zalo: 'Zalo',
  messenger: 'Messenger',
  mail: 'Mail',
  linkedin: 'LinkedIn',
  discord: 'Discord',
  telegram: 'Telegram',
};

// One search box for every channel, at the top of the conversation list. While there is text, matching conversations
// of Zalo, Messenger, Mail, LinkedIn and Discord replace the list; clicking one opens it.
export function UnifiedSearch({
  scope,
  query,
  onQuery,
  results,
  searching,
  onPick,
  onExpandNav,
}: {
  scope?: string;
  query: string;
  onQuery: (value: string) => void;
  results: SearchResult[];
  searching: boolean;
  onPick: (result: SearchResult) => void;
  /** Shown while the left navigation is collapsed: opens it again. */ onExpandNav?: () => void;
}) {
  const active = query.trim().length > 0;
  function renderSearchResults() {
    return (
      active && (
        <div
          className="absolute inset-x-0 top-14 bottom-0 z-[5] overflow-y-auto bg-white dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)"
          role="region"
          aria-label="Kết quả tìm kiếm"
        >
          <p className="m-0 px-4 pt-1 pb-2 text-xs text-[#667085]" role="status">
            {searching ? 'Đang tìm…' : results.length ? `${results.length} kết quả` : 'Không tìm thấy kết quả.'}
          </p>
          {results.map((result) => (
            <div className="relative dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)" key={result.key}>
              <ChannelThreadItem
                thread={{
                  id: result.threadId,
                  accountId: result.accountId,
                  name: result.name,
                  preview: result.preview,
                  timestamp: result.timestamp,
                  unread: result.unread,
                  ...(result.avatar ? { avatar: result.avatar } : {}),
                }}
                channelLabel={LABELS[result.channel]}
                unread={result.unread}
                onClick={() => onPick(result)}
              />
            </div>
          ))}
        </div>
      )
    );
  }
  return (
    <>
      <div className="relative z-[6] mx-3 my-2.5 flex items-center gap-1.5">
        {onExpandNav && (
          <button
            type="button"
            className="grid size-7 flex-none cursor-pointer place-items-center rounded-lg border border-[#e0e6ef] bg-white p-0 text-[#667085] hover:bg-[#eaecf0] hover:text-[#101828] [&_svg]:-rotate-90"
            aria-label="Mở thanh bên"
            title="Mở thanh bên"
            onClick={onExpandNav}
          >
            <Icon name="chevron" size={16} />
          </button>
        )}
        <div
          className="relative z-[6] m-0 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-[#e0e6ef] bg-[#f5f7fa] px-2.5 text-[#66799d] focus-within:border-[#2850e0] focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgba(40,80,224,.14)] dark:border-(--line) dark:bg-(--raised) dark:text-(--ink) dark:focus-within:bg-(--raised) [&_button]:grid [&_button]:size-[22px] [&_button]:cursor-pointer [&_button]:place-items-center [&_button]:rounded-full [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-[#667085] [&_button:hover]:bg-[#e4e7ec] [&_input]:min-w-0 [&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-[13px] [&_input]:text-[#101828] [&_input]:outline-0 [&_input]:[font:inherit] dark:[&_input]:text-(--ink)"
          role="search"
        >
          <Icon name="zoom" size={17} />
          <input
            type="search"
            value={query}
            placeholder={scope ? `Tìm trong ${scope}…` : 'Tìm trong mọi tin nhắn…'}
            aria-label={scope ? `Tìm trong ${scope}` : 'Tìm trong mọi tin nhắn'}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onQuery('');
            }}
          />
          {active && (
            <button type="button" aria-label="Xóa tìm kiếm" onClick={() => onQuery('')}>
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      </div>
      {renderSearchResults()}
    </>
  );
}
