import { projectBlobPath } from './cli-routes.ts';
import { appConfig } from './config.ts';

const SCHEMA_VERSION = 1;
type Runtime = { port: number; token: string; controller: AbortController };
let active: Runtime | null = null;
let pending: Runtime | null = null;
const listeners = new Set<() => void>();

export const connectedCliPort = () => active?.port ?? null;
export function subscribeCliConnection(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function connectedRuntime(): Runtime {
  if (!active) throw new Error('Hãy kết nối Lumina CLI trước.');
  return active;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function closeRuntime(state: Runtime) {
  state.controller.abort();
  if (active !== state) return;
  active = null;
  listeners.forEach((listener) => listener());
}

export function disconnectCli() {
  pending?.controller.abort();
  pending = null;
  if (active) closeRuntime(active);
}

function candidate(port: string, token: string): Runtime {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
    throw new Error('Cổng phải là một số từ 1 đến 65535.');
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Token phải gồm 64 ký tự hex do Lumina CLI cấp.');
  return { port: Number(port), token, controller: new AbortController() };
}

/** `replace` đổi sang phiên khác mà không ngắt giữa chừng; phiên cũ chỉ đóng khi phiên mới nối được. */
export async function connectCli(port: string, token: string, replace = false) {
  if (active && !replace) throw new Error('Hãy ngắt kết nối hiện tại trước.');
  const state = candidate(port.trim(), token.trim());
  pending?.controller.abort();
  pending = state;
  try {
    const ping = await dispatch<unknown>(state, 'app_ping', {}, 5000, 'dispatch');
    if (
      pending !== state ||
      !isRecord(ping) ||
      typeof ping.appVersion !== 'string' ||
      typeof ping.platform !== 'string'
    )
      throw new Error('Invalid handshake');
    active?.controller.abort();
    active = state;
    listeners.forEach((listener) => listener());
  } catch {
    closeRuntime(state);
    throw new Error('Không kết nối được Lumina CLI. Hãy kiểm tra cổng, token và tiến trình đang chạy.');
  } finally {
    if (pending === state) pending = null;
  }
}

async function sessionFetch(state: Runtime, path: string, timeout: number, init: RequestInit) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${state.token}`);
  const signal = AbortSignal.any([state.controller.signal, AbortSignal.timeout(timeout)]);
  try {
    const result = await fetch(`http://127.0.0.1:${state.port}${path}`, {
      ...init,
      headers,
      signal,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    if (result.status === 401 || result.status === 403) closeRuntime(state);
    return result;
  } catch (error) {
    if (!signal.aborted) closeRuntime(state);
    throw error;
  }
}

export async function requestLuminaCli<T = unknown>(
  command: string,
  input: Record<string, unknown>,
  timeoutMs = 30_000,
  route: 'dispatch' | 'videoExport' = 'dispatch',
): Promise<T> {
  return dispatch<T>(connectedRuntime(), command, input, timeoutMs, route);
}

async function dispatch<T>(
  state: Runtime,
  command: string,
  input: Record<string, unknown>,
  timeoutMs: number,
  route: 'dispatch' | 'videoExport',
): Promise<T> {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await sessionFetch(state, appConfig.routes[route], timeoutMs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, schemaVersion: SCHEMA_VERSION, command, input }),
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Không kết nối được Lumina CLI.');
  }

  if (!response.ok) {
    throw new Error(`Lumina CLI từ chối kết nối (${response.status}).`);
  }

  return parseDispatchResponse<T>(response, state, requestId);
}

async function parseDispatchResponse<T>(response: Response, state: Runtime, requestId: string): Promise<T> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    closeRuntime(state);
    throw new Error('Lumina CLI trả dữ liệu không hợp lệ.');
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== SCHEMA_VERSION ||
    value.requestId !== requestId ||
    Object.keys(value).some((key) => !['schemaVersion', 'requestId', 'data', 'error'].includes(key)) ||
    Object.hasOwn(value, 'data') === Object.hasOwn(value, 'error')
  ) {
    closeRuntime(state);
    throw new Error('Lumina CLI trả dữ liệu không hợp lệ.');
  }

  if (isRecord(value.error)) {
    const error = value.error;
    if (
      Object.keys(error).some((key) => !['code', 'message', 'retryable', 'requestId'].includes(key)) ||
      typeof error.code !== 'string' ||
      typeof error.message !== 'string' ||
      typeof error.retryable !== 'boolean' ||
      error.requestId !== requestId
    ) {
      closeRuntime(state);
      throw new Error('Lumina CLI trả lỗi không hợp lệ.');
    }
    throw new Error(error.message);
  }
  if ('error' in value) {
    closeRuntime(state);
    throw new Error('Lumina CLI trả lỗi không hợp lệ.');
  }
  return value.data as T;
}

export async function uploadLuminaBlob(projectId: string, name: string, bytes: Uint8Array): Promise<void> {
  const state = connectedRuntime();
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  const response = await sessionFetch(state, projectBlobPath(projectId, name), 60_000, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Blob([body.buffer]),
  });
  if (!response.ok) throw new Error(`Không tải được tệp lên Lumina CLI (${response.status}).`);
}

export async function downloadLuminaBlob(projectId: string, name: string): Promise<ArrayBuffer> {
  const state = connectedRuntime();
  const response = await sessionFetch(state, projectBlobPath(projectId, name), 60_000, {
    method: 'GET',
  });
  if (!response.ok) throw new Error(`Không đọc được tệp từ Lumina CLI (${response.status}).`);
  return response.arrayBuffer();
}

export interface LuminaEventRecord {
  id: number;
  topic: string;
  event: unknown;
}

export async function pollLuminaEvents(after: number): Promise<{
  events: LuminaEventRecord[];
  latest: number;
  lost: boolean;
}> {
  const state = connectedRuntime();
  const response = await sessionFetch(
    state,
    `${appConfig.routes.events}?after=${encodeURIComponent(String(after))}`,
    30_000,
    {
      method: 'GET',
    },
  );
  if (!response.ok) throw new Error(`Lumina CLI từ chối event feed (${response.status}).`);
  const value: unknown = await response.json();
  if (
    !isRecord(value) ||
    !Array.isArray(value.events) ||
    typeof value.latest !== 'number' ||
    typeof value.lost !== 'boolean'
  ) {
    throw new Error('Lumina CLI trả event feed không hợp lệ.');
  }
  const events = value.events.filter(
    (item): item is Record<string, unknown> =>
      isRecord(item) &&
      typeof item.id === 'number' &&
      typeof item.topic === 'string' &&
      Object.hasOwn(item, 'event') &&
      Object.keys(item).every((key) => ['id', 'topic', 'event'].includes(key)),
  );
  if (events.length !== value.events.length) throw new Error('Lumina CLI trả event không hợp lệ.');
  return {
    events: events as unknown as LuminaEventRecord[],
    latest: value.latest,
    lost: value.lost,
  };
}
