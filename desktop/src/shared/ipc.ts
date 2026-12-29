import { invoke } from '@tauri-apps/api/core';
import {
  COMMANDS,
  ERROR_CODES,
  SAFE_DETAIL_KEYS,
  SCHEMA_VERSION,
  type CommandMap,
  type CommandName,
  type ErrorCode,
  type IpcErrorBody,
  type RequestEnvelope,
  type ResultEnvelope,
} from '../../../packages/contracts/src/index';
import type { JsonObject, JsonValue } from './json';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SAFE_REVISION = Number.MAX_SAFE_INTEGER;

export class IpcError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly requestId: string;
  readonly detailsSafe?: Record<string, string>;

  constructor(body: IpcErrorBody) {
    super(body.message);
    this.name = 'IpcError';
    this.code = body.code;
    this.retryable = body.retryable;
    this.requestId = body.requestId;
    this.detailsSafe = body.detailsSafe;
  }
}

export interface CallOptions {
  idempotencyKey?: string;
  expectedRevision?: number;
}

function newRequestId(): string {
  return crypto.randomUUID();
}

function localError(code: ErrorCode, requestId: string, field?: string): IpcError {
  return new IpcError({
    code,
    message: code === 'INVALID_INPUT' ? 'Yêu cầu không hợp lệ.' : 'Lỗi nội bộ. Thử lại sau.',
    retryable: false,
    requestId,
    ...(field ? { detailsSafe: { field } } : {}),
  });
}

/** Runtime validation of an outgoing request before it reaches the native boundary. */
export function validateRequest<Input>(
  command: string,
  envelope: RequestEnvelope<Input>,
): asserts command is CommandName {
  const { requestId } = envelope;
  if (!(COMMANDS as readonly string[]).includes(command)) {
    throw localError('INVALID_INPUT', requestId, 'command');
  }
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw localError('INVALID_INPUT', requestId.slice(0, 64), 'requestId');
  }
  if (envelope.schemaVersion !== SCHEMA_VERSION) {
    throw localError('INVALID_INPUT', requestId, 'schemaVersion');
  }
  validateOptions(envelope, requestId);
  if (typeof envelope.input !== 'object' || envelope.input === null || Array.isArray(envelope.input)) {
    throw localError('INVALID_INPUT', requestId, 'input');
  }
}

function validateOptions(envelope: CallOptions, requestId: string) {
  if ('idempotencyKey' in envelope && (typeof envelope.idempotencyKey !== 'string' || !REQUEST_ID_PATTERN.test(envelope.idempotencyKey))) {
    throw localError('INVALID_INPUT', requestId, 'idempotencyKey');
  }
  const revision = envelope.expectedRevision;
  if ('expectedRevision' in envelope && (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision > MAX_SAFE_REVISION)) {
    throw localError('INVALID_INPUT', requestId, 'expectedRevision');
  }
}

type RawResult = ResultEnvelope<JsonValue> | JsonValue;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readIpcError(error: unknown, requestId: string): IpcError {
  if (
    !isRecord(error) ||
    typeof error.code !== 'string' ||
    !(ERROR_CODES as readonly string[]).includes(error.code) ||
    typeof error.message !== 'string' ||
    typeof error.retryable !== 'boolean'
  ) {
    throw localError('INTERNAL', requestId);
  }
  const details: Record<string, string> = {};
  if (isRecord(error.detailsSafe)) {
    for (const key of SAFE_DETAIL_KEYS) {
      const value = error.detailsSafe[key];
      if (typeof value === 'string') details[key] = value;
    }
  }
  return new IpcError({
    code: error.code as ErrorCode,
    message: error.message,
    retryable: error.retryable,
    requestId,
    ...(Object.keys(details).length ? { detailsSafe: details } : {}),
  });
}

/** Maps an untrusted native response to data or a safe IpcError. */
export function unwrapResult<T>(raw: RawResult, requestId: string): T {
  if (!isRecord(raw) || raw.schemaVersion !== SCHEMA_VERSION || raw.requestId !== requestId) {
    throw localError('INTERNAL', requestId);
  }
  const error = raw.error;
  if ('error' in raw) {
    throw readIpcError(error, requestId);
  }
  if (!('data' in raw) || !['object', 'boolean', 'string', 'number'].includes(typeof raw.data)) {
    throw localError('INTERNAL', requestId);
  }
  return raw.data as T;
}

export async function callCommand<K extends CommandName>(
  command: K,
  input: CommandMap[K]['input'],
  options: CallOptions = {},
): Promise<CommandMap[K]['output']> {
  const requestId = newRequestId();
  const envelope: RequestEnvelope<CommandMap[K]['input']> = {
    requestId,
    schemaVersion: SCHEMA_VERSION,
    input,
    ...('idempotencyKey' in options ? { idempotencyKey: options.idempotencyKey } : {}),
    ...('expectedRevision' in options ? { expectedRevision: options.expectedRevision } : {}),
  };
  validateRequest(command, envelope);
  let raw: ResultEnvelope<JsonValue>;
  try {
    raw = await invoke<ResultEnvelope<JsonValue>>(command, { request: envelope });
  } catch {
    // Transport-level rejection (e.g. capability denied). Never surface raw native text.
    throw localError('INTERNAL', requestId);
  }
  return unwrapResult<CommandMap[K]['output']>(raw, requestId);
}
