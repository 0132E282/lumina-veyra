import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

// Bản nháp tin nhắn: dữ liệu riêng của Lumina, lưu cục bộ (localStorage) theo kênh/tài khoản; không đồng bộ lên nền tảng chat.
const KEY = 'veyra.drafts.v1.';
const MAX_THREADS = 200;
const MAX_LENGTH = 10000;
type Drafts = Record<string, string>;

function load(namespace: string): Drafts {
  try {
    const value = JSON.parse(localStorage.getItem(KEY + namespace) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1].trim(),
      ),
    );
  } catch {
    return {};
  }
}

/** Như `useState` cho bản nháp theo hội thoại, nhưng giữ lại sau khi đóng app và tách riêng theo `namespace` (kênh + tài khoản). */
export function usePersistedDrafts(namespace: string): [Drafts, Dispatch<SetStateAction<Drafts>>] {
  const [state, setState] = useState(() => ({ namespace, drafts: load(namespace) }));
  useEffect(() => {
    setState((previous) => (previous.namespace === namespace ? previous : { namespace, drafts: load(namespace) }));
  }, [namespace]);
  const drafts = state.namespace === namespace ? state.drafts : {};
  const setDrafts = useCallback<Dispatch<SetStateAction<Drafts>>>(
    (action) => {
      setState((previous) => {
        const base = previous.namespace === namespace ? previous.drafts : load(namespace);
        return { namespace, drafts: typeof action === 'function' ? action(base) : action };
      });
    },
    [namespace],
  );
  useEffect(() => {
    if (state.namespace !== namespace) return;
    const timer = window.setTimeout(() => {
      const entries = Object.entries(state.drafts)
        .filter(([, text]) => text.trim())
        .slice(-MAX_THREADS)
        .map(([thread, text]) => [thread, text.slice(0, MAX_LENGTH)]);
      try {
        if (entries.length) localStorage.setItem(KEY + namespace, JSON.stringify(Object.fromEntries(entries)));
        else localStorage.removeItem(KEY + namespace);
      } catch {
        /* Bản nháp chỉ là tiện ích; bỏ qua khi không lưu được. */
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [state, namespace]);
  return [drafts, setDrafts];
}
