import type { JsonValue } from '@/shared/json';
// Only accept lists of message signatures. Ignore stale entries per account.
export function parseReadReceipts(raw: string | null): Record<string, string[]> {
  const data: JsonValue = JSON.parse(raw ?? '{}');
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return Object.fromEntries(
    Object.entries(data).flatMap(([account, signatures]) =>
      Array.isArray(signatures)
        ? [[account, signatures.filter((value): value is string => typeof value === 'string').slice(-200)]]
        : [],
    ),
  );
}
