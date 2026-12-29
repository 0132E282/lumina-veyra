import { ui } from '@/components/ui';
import { appConfig } from '@/shared/config';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { connectedCliPort, connectCli, subscribeCliConnection } from '@/shared/luminaCli';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type FormEvent,
  type PropsWithChildren,
} from 'react';

/** Đọc phiên CLI ghi trên máy rồi tự nối; CLI chưa chạy thì thử lại sau. */
async function connectFromSession() {
  const ready = parseReadyLine((await invoke<string | null>('cli_session')) ?? '');
  if (ready?.port) await connectCli(ready.port, ready.token);
}

function useAutoConnect() {
  useEffect(() => {
    if (!isTauri()) return;
    let timer = 0;
    let stopped = false;
    async function attempt() {
      await connectFromSession().catch(() => null);
      if (!stopped && !connectedCliPort()) timer = window.setTimeout(attempt, 2000);
    }
    void attempt();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);
}

const PORT_KEY = 'lumina.cliPort';
const fieldLabel = 'text-[13px] font-semibold text-(--muted)';

// Chỉ nhớ cổng; token đổi theo từng phiên CLI nên không lưu.
function savedPort() {
  try {
    return localStorage.getItem(PORT_KEY) || String(appConfig.routes.servicePort);
  } catch {
    return String(appConfig.routes.servicePort);
  }
}

function rememberPort(port: string) {
  try {
    localStorage.setItem(PORT_KEY, port);
  } catch {
    // Không lưu được thì lần sau dùng cổng mặc định.
  }
}

/** Tìm token và cổng trong đoạn chép từ CLI, kể cả khi thừa chữ hoặc bị ngắt dòng. */
function parseReadyLine(text: string) {
  const compact = text.replace(/\s+/g, '');
  const token = compact.match(/[0-9a-f]{64}/)?.[0];
  if (!token) return null;
  return { port: compact.match(/"port":(\d{1,5})/)?.[1] ?? null, token };
}

function ConnectionForm() {
  const [port, setPort] = useState(savedPort);
  const token = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !token.current) return;
    setBusy(true);
    setError('');
    try {
      await connectCli(port, token.current.value, true);
      rememberPort(port.trim());
      token.current.value = '';
    } catch (failure) {
      if (token.current) token.current.value = '';
      setError(failure instanceof Error ? failure.message : 'Không kết nối được Lumina CLI.');
    } finally {
      setBusy(false);
    }
  }
  function fillFromReadyLine(event: ClipboardEvent<HTMLInputElement>) {
    const ready = parseReadyLine(event.clipboardData.getData('text'));
    if (!ready) return;
    event.preventDefault();
    if (ready.port) setPort(ready.port);
    event.currentTarget.value = ready.token;
  }
  return (
    <form
      autoComplete="off"
      onSubmit={submit}
      className="grid w-full gap-4 max-w-sm rounded-2xl border border-(--line) bg-(--surface) p-6 text-left"
    >
      <label className="grid gap-1.5">
        <span className={fieldLabel}>Token phiên CLI</span>
        <input
          ref={token}
          className={`${ui.input} min-h-10`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          required
          onPaste={fillFromReadyLine}
        />
      </label>
      <label className="grid gap-1.5">
        <span className={fieldLabel}>Cổng trên 127.0.0.1</span>
        <input
          className={`${ui.input} min-h-10`}
          inputMode="numeric"
          pattern="[0-9]{1,5}"
          required
          maxLength={5}
          value={port}
          onChange={(event) => setPort(event.target.value)}
        />
      </label>
      {error && (
        <p className={ui.settingsError} role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={ui.btnPrimary}>
        {busy ? 'Đang kết nối…' : 'Kết nối'}
      </button>
    </form>
  );
}

/** Cài đặt › Hệ thống: phiên đang dùng và cách đổi sang phiên khác. */
export function CliConnectionSettings() {
  const port = useSyncExternalStore(subscribeCliConnection, connectedCliPort);
  return (
    <div className="grid gap-3">
      <p className={ui.hint} role="status">
        {port ? `Đang kết nối Lumina CLI ở cổng ${port}.` : 'Chưa kết nối Lumina CLI.'} App tự kết nối khi mở.
      </p>
      <ConnectionForm />
    </div>
  );
}

function StartScreen() {
  useAutoConnect();
  return (
    <main className="grid min-h-dvh place-items-center bg-(--base) p-5 text-(--ink)">
      <div className="grid w-full max-w-sm justify-items-center gap-4 text-center">
        <img src="/logo.svg" alt="" width={64} height={64} />
        <h1 className="m-0 text-2xl font-bold">Veyra AI</h1>
        <p className={ui.hint} role="status">
          Đang kết nối…
        </p>
        {/* Bản chạy trên trình duyệt không đọc được phiên CLI nên phải nhập tay. */}
        {!isTauri() && <ConnectionForm />}
      </div>
    </main>
  );
}

export function CliConnectionGate({ children, onReady }: PropsWithChildren<{ onReady?: () => () => void }>) {
  const port = useSyncExternalStore(subscribeCliConnection, connectedCliPort);
  useEffect(() => {
    if (!port) return;
    // Drop account-scoped stores, cached results and event cursors before attaching to another process.
    const unsubscribe = subscribeCliConnection(() => {
      if (!connectedCliPort()) window.location.reload();
    });
    let stopped = false;
    let cleanup: (() => void) | null = null;
    queueMicrotask(() => {
      if (!stopped && onReady) cleanup = onReady();
    });
    return () => {
      stopped = true;
      unsubscribe();
      cleanup?.();
    };
  }, [port, onReady]);
  // Đăng xuất (mất kết nối) thì đóng trình duyệt bên phải, kể cả khi trang đã nạp lại.
  useEffect(() => {
    if (!port && isTauri()) void invoke('side_browser', { open: false }).catch(() => undefined);
  }, [port]);
  return port ? children : <StartScreen />;
}
