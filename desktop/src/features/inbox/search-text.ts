/** Lower case without accents, so "phuc" finds "Phúc". */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

export type SearchResult = {
  key: string;
  channel: 'zalo' | 'messenger' | 'mail' | 'linkedin' | 'discord' | 'telegram';
  accountId: string;
  threadId: string;
  name: string;
  preview: string;
  avatar?: string;
  timestamp: number;
  unread: boolean;
  /** Where it matched: the conversation title or a message. */
  match: 'name' | 'text';
  /** Zalo only: key of the conversation in the Zalo list. */
  zaloKey?: string;
};

/** Titles first, then message matches; newest first inside each group. */
export const rankResults = (results: SearchResult[]) =>
  [...results].sort(
    (left, right) => Number(right.match === 'name') - Number(left.match === 'name') || right.timestamp - left.timestamp,
  );
