export type ChatEmptyState = 'messages' | 'loading' | 'empty';

/** What a conversation area shows: its messages, a loading state while they are still being read, or "no messages" only once loading is over. */
export function chatEmptyState(messageCount: number, loading: boolean): ChatEmptyState {
  if (messageCount > 0) return 'messages';
  return loading ? 'loading' : 'empty';
}
