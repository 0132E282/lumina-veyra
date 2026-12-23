/** Scrolls a list back to its top, smoothly unless the user asked the system for less motion. */
export function scrollListToTop(list: HTMLElement | null) {
  if (!list || list.scrollTop === 0) return;
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  list.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
}

/** Scrolls a chat to its newest message: at once when another conversation was opened, smoothly when a new message arrives. */
export function scrollChatToEnd(pane: HTMLElement, switched: boolean) {
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (switched || calm) pane.scrollTop = pane.scrollHeight;
  else pane.scrollTo({ top: pane.scrollHeight, behavior: 'smooth' });
}
