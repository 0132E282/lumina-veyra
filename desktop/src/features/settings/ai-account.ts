// Mỗi mạng có tối đa một tài khoản của trợ lý, lưu trên máy theo khóa tài khoản sẵn có.
import type { AssistantId } from './social-networks';

export type Identity = { key: string; name: string };
const KEY = 'lumina.ai.identity.v1';

export function readIdentities(store: Pick<Storage, 'getItem'>): Partial<Record<AssistantId, Identity>> {
  try {
    const value = JSON.parse(store.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** `null` là bỏ tài khoản của trợ lý ở mạng đó; không lưu được thì ném lỗi. */
export function saveIdentity(network: AssistantId, identity: Identity | null) {
  const next = readIdentities(localStorage);
  if (identity) next[network] = identity;
  else delete next[network];
  localStorage.setItem(KEY, JSON.stringify(next));
}
