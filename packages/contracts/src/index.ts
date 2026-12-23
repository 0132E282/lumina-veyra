// Public IPC contract. The Rust DTOs in apps/desktop/src-tauri/src/ipc.rs are the
// source of truth; a Rust unit test (ipc::tests::ts_contract_parity) fails when
// SCHEMA_VERSION, ERROR_CODES or COMMANDS drift from this file.
// See system/data-and-contracts.md section 4.

export const SCHEMA_VERSION = 1;

export const ERROR_CODES = [
  "INVALID_INPUT",
  "NOT_FOUND",
  "ACCOUNT_MISMATCH",
  "CAPABILITY_UNAVAILABLE",
  "AUTH_REQUIRED",
  "VAULT_LOCKED",
  "CONFLICT",
  "RATE_LIMITED",
  "OFFLINE",
  "REMOTE_RESULT_UNKNOWN",
  "MEDIA_MISSING",
  "UNSUPPORTED_FORMAT",
  "DISK_FULL",
  "CANCEL_PENDING",
  "SCHEMA_INCOMPATIBLE",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Commands exposed through the typed envelope. Must equal the Tauri capability allowlist. */
export const COMMANDS = [
  "app_ping",
] as const;
export type CommandName = (typeof COMMANDS)[number];

/** Keys allowed inside error.detailsSafe. */
export const SAFE_DETAIL_KEYS = ["field", "limit"] as const;

export interface RequestEnvelope<TInput> {
  requestId: string;
  schemaVersion: number;
  input: TInput;
  /** Required by mutations that can cause side effects. */
  idempotencyKey?: string;
  /** Required when editing a revisioned document. */
  expectedRevision?: number;
}

export interface IpcErrorBody {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  requestId: string;
  detailsSafe?: Record<string, string>;
}

export interface ResultEnvelope<TData> {
  schemaVersion: number;
  requestId: string;
  data?: TData;
  error?: IpcErrorBody;
}

export type AppPingInput = Record<string, never>;
export interface AppPingData {
  appVersion: string;
  platform: string;
}

export interface CommandMap {
  app_ping: { input: AppPingInput; output: AppPingData };
}
