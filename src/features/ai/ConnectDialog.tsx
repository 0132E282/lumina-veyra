import { useEffect } from "react";
import { closeConnectDialog, refreshProviders, useAi } from "@/features/ai/aiCli";
import { ProviderKeys } from "@/features/ai/ProviderKeys";

export function ConnectDialog() {
  const ai = useAi();

  useEffect(() => {
    if (!ai.connectOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeConnectDialog(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ai.connectOpen]);

  if (!ai.connectOpen) return null;
  return (
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) closeConnectDialog(); }}>
      <section className="connect-dialog" role="dialog" aria-modal="true" aria-labelledby="connect-title">
        <h2 id="connect-title">Kết nối AI</h2>

        <ProviderKeys />
        <div className="connect-actions">
          <button type="button" className="chat-secondary-button" onClick={() => { void refreshProviders(); }} disabled={ai.checking}>{ai.checking ? "Đang kiểm tra…" : "Kiểm tra lại"}</button>
          <button type="button" className="chat-primary-button connect-close" onClick={closeConnectDialog}>Xong</button>
        </div>
      </section>
    </div>
  );
}
