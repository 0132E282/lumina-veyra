import { Icon } from '@/components/Icon';
import { ChannelThreadItem } from '@/features/inbox/ChannelThreadItem';
import type { SearchResult } from '@/features/inbox/search-text';

const LABELS: Record<SearchResult['channel'], string> = { zalo: 'Zalo', messenger: 'Messenger', mail: 'Mail', linkedin: 'LinkedIn' };

// One search box for every channel, at the top of the conversation list. While there is text, matching conversations
// of Zalo, Messenger, Mail and LinkedIn replace the list; clicking one opens it.
export function UnifiedSearch({ query, onQuery, results, searching, onPick, onExpandNav }: { query: string; onQuery: (value: string) => void; results: SearchResult[]; searching: boolean; onPick: (result: SearchResult) => void; /** Shown while the left navigation is collapsed: opens it again. */ onExpandNav?: () => void }) {
  const active = query.trim().length > 0;
  return <>
    <div className="unified-list-search-row">
      {onExpandNav && <button type="button" className="unified-nav-expand" aria-label="Mở thanh bên" title="Mở thanh bên" onClick={onExpandNav}><Icon name="chevron" size={16} /></button>}
      <div className="unified-list-search" role="search">
        <Icon name="zoom" size={17} />
        <input type="search" value={query} placeholder="Tìm trong mọi tin nhắn…" aria-label="Tìm trong mọi tin nhắn" onChange={(event) => onQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onQuery(''); }} />
        {active && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => onQuery('')}><Icon name="close" size={14} /></button>}
      </div>
    </div>
    {active && <div className="unified-search-results" role="region" aria-label="Kết quả tìm kiếm">
      <p className="unified-search-count" role="status">{searching ? 'Đang tìm…' : results.length ? `${results.length} kết quả` : 'Không tìm thấy kết quả.'}</p>
      {results.map((result) => <div className="inbox-thread-row" key={result.key}>
        <ChannelThreadItem
          thread={{ id: result.threadId, accountId: result.accountId, name: result.name, preview: result.preview, timestamp: result.timestamp, unread: result.unread, ...(result.avatar ? { avatar: result.avatar } : {}) }}
          channelLabel={LABELS[result.channel]} unread={result.unread} onClick={() => onPick(result)} />
      </div>)}
    </div>}
  </>;
}
