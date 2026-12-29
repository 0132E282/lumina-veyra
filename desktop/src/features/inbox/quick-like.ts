export type QuickLikeAction = 'like' | 'unlike' | 'open';

/** Corner button: like at once when nothing is shown, unlike own lone 👍, otherwise open the picker. */
export function quickLikeAction(mine: string | null = null, display: ReadonlySet<string>): QuickLikeAction {
  if (display.size === 0 && !mine) return 'like';
  if (mine === '👍' && display.size === 1 && display.has('👍')) return 'unlike';
  return 'open';
}
