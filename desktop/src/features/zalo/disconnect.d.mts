export function forgetThenStop(
  forget: () => Promise<void>,
  stop: () => Promise<void>,
): Promise<{ vaultError: Error | string | null; stopError: Error | string | null }>;
