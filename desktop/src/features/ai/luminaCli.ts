import { Command, type Child } from '@tauri-apps/plugin-shell';

type ServiceSession = { baseUrl: string; token: string };
type Runtime = { child: Child; session: ServiceSession; closed: boolean };

const SCHEMA_VERSION = 1;
let runtime: Runtime | null = null;
let starting: Promise<Runtime> | null = null;

// A reloaded window starts its own CLI. Stop the old one so two processes never drive the same browser profiles.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => void runtime?.child.kill().catch(() => undefined));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function failRuntime(state: Runtime, _error: Error) {
  if (state.closed) return;
  state.closed = true;
  if (runtime === state) runtime = null;
  void state.child.kill().catch(() => undefined);
}

function validReady(value: unknown): value is { kind: string; schemaVersion: number; port: number; token: string } {
  return (
    isRecord(value) &&
    value.kind === 'lumina-service-ready' &&
    value.schemaVersion === SCHEMA_VERSION &&
    typeof value.port === 'number' &&
    Number.isInteger(value.port) &&
    value.port > 0 &&
    value.port <= 65535 &&
    typeof value.token === 'string' &&
    /^[a-f0-9]{64}$/.test(value.token)
  );
}

async function getRuntime(): Promise<Runtime> {
  if (runtime && !runtime.closed) return runtime;
  if (starting) return starting;

  let readyResolve!: (session: ServiceSession) => void;
  let readyReject!: (error: Error) => void;
  const ready = new Promise<ServiceSession>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  let stdoutBuffer = '';
  let settled = false;
  const command = Command.sidecar('binaries/lumina', ['serve-http']);
  command.stdout.on('data', (chunk) => {
    if (settled) return;
    stdoutBuffer += chunk;
    if (stdoutBuffer.length > 4096) {
      settled = true;
      readyReject(new Error('Lumina CLI trả tín hiệu khởi động không hợp lệ.'));
      return;
    }
    const newline = stdoutBuffer.indexOf('\n');
    if (newline < 0) return;
    settled = true;
    try {
      const value: unknown = JSON.parse(stdoutBuffer.slice(0, newline));
      if (!validReady(value)) throw new Error('Lumina CLI trả tín hiệu khởi động không hợp lệ.');
      readyResolve({ baseUrl: `http://127.0.0.1:${value.port}`, token: value.token });
    } catch (error) {
      readyReject(asError(error));
    }
  });
  command.on('error', () => {
    if (!settled) {
      settled = true;
      readyReject(new Error('Không khởi chạy được Lumina CLI.'));
    }
  });
  command.on('close', () => {
    if (!settled) {
      settled = true;
      readyReject(new Error('Lumina CLI đã dừng trước khi sẵn sàng.'));
    }
  });

  starting = command
    .spawn()
    .then(async (child) => {
      try {
        let timeoutId: ReturnType<typeof setTimeout>;
        const timeout = new Promise<ServiceSession>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Lumina CLI không khởi động kịp thời.')), 10_000);
        });
        let session: ServiceSession;
        try {
          session = await Promise.race([ready, timeout]);
        } finally {
          clearTimeout(timeoutId!);
        }
        const state: Runtime = { child, session, closed: false };
        command.on('close', () => {
          state.closed = true;
          if (runtime === state) runtime = null;
        });
        runtime = state;
        return state;
      } catch (error) {
        await child.kill().catch(() => undefined);
        throw error;
      }
    })
    .catch((error: unknown) => {
      throw asError(error);
    })
    .finally(() => {
      starting = null;
    });

  return starting;
}

export async function requestLuminaCli<T = unknown>(
  command: string,
  input: Record<string, unknown>,
  timeoutMs = 30_000,
  path: '/v1/dispatch' | '/v1/video-export' = '/v1/dispatch',
): Promise<T> {
  const state = await getRuntime();
  if (state.closed) throw new Error('Lumina CLI đã dừng.');

  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetch(`${state.session.baseUrl}${path}`, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${state.session.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requestId, schemaVersion: SCHEMA_VERSION, command, input }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Không kết nối được Lumina CLI.');
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      failRuntime(state, new Error('Phiên kết nối Lumina CLI không hợp lệ.'));
    }
    throw new Error(`Lumina CLI từ chối kết nối (${response.status}).`);
  }

  let value: unknown;
  try {
    value = await response.json();
  } catch {
    failRuntime(state, new Error('Lumina CLI trả dữ liệu không hợp lệ.'));
    throw new Error('Lumina CLI trả dữ liệu không hợp lệ.');
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== SCHEMA_VERSION ||
    value.requestId !== requestId ||
    Object.keys(value).some((key) => !['schemaVersion', 'requestId', 'data', 'error'].includes(key)) ||
    Object.hasOwn(value, 'data') === Object.hasOwn(value, 'error')
  ) {
    failRuntime(state, new Error('Lumina CLI trả dữ liệu không hợp lệ.'));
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
      failRuntime(state, new Error('Lumina CLI trả lỗi không hợp lệ.'));
      throw new Error('Lumina CLI trả lỗi không hợp lệ.');
    }
    throw new Error(error.message);
  }
  if (value.error !== undefined) {
    failRuntime(state, new Error('Lumina CLI trả lỗi không hợp lệ.'));
    throw new Error('Lumina CLI trả lỗi không hợp lệ.');
  }
  return value.data as T;
}

export async function uploadLuminaBlob(projectId: string, name: string, bytes: Uint8Array): Promise<void> {
  const state = await getRuntime();
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  const response = await fetch(
    `${state.session.baseUrl}/v1/projects/${encodeURIComponent(projectId)}/blobs/${encodeURIComponent(name)}`,
    {
      method: 'PUT',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: `Bearer ${state.session.token}`, 'Content-Type': 'application/octet-stream' },
      body: new Blob([body.buffer]),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!response.ok) throw new Error(`Không tải được tệp lên Lumina CLI (${response.status}).`);
}

export async function downloadLuminaBlob(projectId: string, name: string): Promise<ArrayBuffer> {
  const state = await getRuntime();
  const response = await fetch(
    `${state.session.baseUrl}/v1/projects/${encodeURIComponent(projectId)}/blobs/${encodeURIComponent(name)}`,
    {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: `Bearer ${state.session.token}` },
      signal: AbortSignal.timeout(60_000),
    },
  );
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
  const state = await getRuntime();
  const response = await fetch(`${state.session.baseUrl}/v1/events?after=${encodeURIComponent(String(after))}`, {
    method: 'GET',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { Authorization: `Bearer ${state.session.token}` },
    signal: AbortSignal.timeout(30_000),
  });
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
