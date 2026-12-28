/** Unsaved AI prompts remain in memory for this app session, separated by provider account and chat. */
export type ComposerDraft = { text: string; sourceId: string; tag: string; cursor: number; revision: number };
export type DraftSession = { selected: string; drafts: Map<string, ComposerDraft> };

const sessions = new Map<string, DraftSession>();
const emptyDraft = (): ComposerDraft => ({ text: '', sourceId: '', tag: '', cursor: 0, revision: 0 });

export function draftSession(account: string): DraftSession {
  let session = sessions.get(account);
  if (!session) {
    session = { selected: '', drafts: new Map() };
    sessions.set(account, session);
  }
  return session;
}

export function composerDraft(session: DraftSession, chatId: string): ComposerDraft {
  let draft = session.drafts.get(chatId);
  if (!draft) {
    draft = emptyDraft();
    session.drafts.set(chatId, draft);
  }
  return draft;
}

export function moveComposerDraft(session: DraftSession, from: string, to: string): void {
  if (from === to) return;
  session.drafts.set(to, composerDraft(session, from));
  session.drafts.delete(from);
}

export function clearSubmittedDraft(session: DraftSession, chatId: string, revision: number): boolean {
  const draft = session.drafts.get(chatId);
  if (!draft || draft.revision !== revision) return false;
  session.drafts.delete(chatId);
  return true;
}
