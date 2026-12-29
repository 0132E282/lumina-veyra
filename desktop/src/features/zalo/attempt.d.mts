export function acceptsAttempt(current: string | null, incoming?: string | null): boolean;
export function statusAfterStop(
  status: string,
  error: string | null,
  unconfirmed: boolean,
): { status: string; error: string | null };
