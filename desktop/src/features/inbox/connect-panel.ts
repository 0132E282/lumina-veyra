/** The inline sign-in card only replaces the message area while no conversation is selected. */
export function shouldShowConnectPanel({
  hasConversation,
  hasPanel,
}: {
  hasConversation: boolean;
  hasPanel: boolean;
}): boolean {
  return hasPanel && !hasConversation;
}

// Auto margins on the card center it when space permits and leave the top reachable on short screens.
export const connectPanelLayout = 'flex min-h-0 min-w-0 flex-1 overflow-auto py-4';
