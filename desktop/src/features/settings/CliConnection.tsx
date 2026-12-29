import { ui } from '@/components/ui';
import { connectedCliPort, connectCli, disconnectCli, subscribeCliConnection } from '@/shared/luminaCli';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type PropsWithChildren } from 'react';

export function CliDisconnectButton() {
  const port = useSyncExternalStore(subscribeCliConnection, connectedCliPort);
  if (!port) return null;
  return (
    <button className={ui.btnSecondary} type="button" onClick={disconnectCli}>
      Ngắt kết nối CLI · {port}
    </button>
  );
}

function ConnectionForm() {
  const [port, setPort] = useState('');
  const token = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !token.current) return;
    setBusy(true);
    setError('');
    try {
      await connectCli(port, token.current.value);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không kết nối được Lumina CLI.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-(--base) p-5 text-(--ink)">
      <form
        autoComplete="off"
        onSubmit={submit}
        className="grid w-full max-w-sm gap-4 rounded-2xl border border-(--line) bg-(--surface) p-6"
      >
        <h1 className="m-0 text-xl font-bold">Kết nối Lumina CLI</h1>
        <p className={ui.hint}>
          Chạy <code>lumina serve-http</code> trên máy này, rồi nhập <code>port</code> và <code>token</code> từ dòng
          thông báo của CLI.
        </p>
        <label className="grid gap-1.5">
          <span className={ui.label}>Cổng trên 127.0.0.1</span>
          <input
            className={ui.input}
            inputMode="numeric"
            pattern="[0-9]{1,5}"
            required
            maxLength={5}
            value={port}
            onChange={(event) => setPort(event.target.value)}
          />
        </label>
        <label className="grid gap-1.5">
          <span className={ui.label}>Token phiên CLI</span>
          <input ref={token} className={ui.input} type="password" autoComplete="off" spellCheck={false} required />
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
  return port ? children : <ConnectionForm />;
}
