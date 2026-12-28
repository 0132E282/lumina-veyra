// Whether AI may take part in answering mail of an account. Off by default; stored on this device, one switch per account.
const KEY = 'mail-ai-reply';

function readAll(): Record<string, boolean> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
export const isAiReplyEnabled = (account: string): boolean => readAll()[account.toLowerCase()] === true;
export function setAiReplyEnabled(account: string, on: boolean) {
  const all = readAll();
  if (on) all[account.toLowerCase()] = true;
  else delete all[account.toLowerCase()];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* Storage is optional. */
  }
}
