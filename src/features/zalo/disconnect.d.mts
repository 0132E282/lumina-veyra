export function forgetThenStop(forget: () => Promise<unknown>, stop: () => Promise<unknown>): Promise<{ vaultError: unknown; stopError: unknown }>;
