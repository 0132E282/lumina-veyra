import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { VideoProject } from "@/project";
import { blobToBase64 } from "@/features/media/gen";

interface ExportPoll { status: "running" | "done" | "error"; error: string | null; done: number; total: number; path: string | null }

export function ExportDialog({ project, onClose }: { project: VideoProject; onClose: () => void }) {
  const clips = (project.scenes ?? []).filter((scene) => scene.video);
  const total = (project.scenes ?? []).length;
  const [phase, setPhase] = useState<"ready" | "running" | "done" | "error">("ready");
  const [progress, setProgress] = useState({ done: 0, total: clips.length });
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && phase !== "running") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, phase]);

  async function start() {
    setPhase("running");
    setError(null);
    try {
      const requestId = crypto.randomUUID();
      const payload = await Promise.all(clips.map(async (scene) => ({ data: await blobToBase64(scene.video as Blob) })));
      await invoke("video_export_start", { requestId, title: project.title, aspectRatio: project.aspectRatio, clips: payload });
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        const poll = await invoke<ExportPoll>("video_export_poll", { requestId });
        setProgress({ done: poll.done, total: poll.total });
        if (poll.status === "error") throw new Error(poll.error ?? "Xuất video không thành công.");
        if (poll.status === "done") { setPath(poll.path); setPhase("done"); return; }
      }
    } catch (reason: unknown) {
      setError(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Xuất video không thành công.");
      setPhase("error");
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && phase !== "running") onClose(); }}>
      <section className="connect-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <h2 id="export-title">Xuất video</h2>
        {phase === "ready" ? (
          <>
            <p className="connect-intro">Ghép {clips.length}/{total} video đã tạo theo thứ tự thành một tệp MP4 ({project.aspectRatio}). Video chưa tạo sẽ bị bỏ qua. Tệp lưu vào thư mục Movies/Videos của bạn, trong mục "Lumina Veyra". Cần ffmpeg trên máy.</p>
            <div className="connect-actions"><button type="button" className="chat-secondary-button" onClick={onClose}>Hủy</button><button type="button" className="chat-primary-button connect-close" onClick={() => { void start(); }}>Xuất video</button></div>
          </>
        ) : null}
        {phase === "running" ? <p className="scene-busy"><span className="thinking-spinner" aria-hidden="true" /> Đang xử lý clip {Math.min(progress.done + 1, progress.total)}/{progress.total}…</p> : null}
        {phase === "done" ? (
          <>
            <p className="connect-intro">Đã xuất xong. Tệp nằm ở:</p>
            <p className="export-path">{path}</p>
            <div className="connect-actions">
              <button type="button" className="chat-secondary-button" onClick={() => { if (path) void invoke("reveal_export", { path }).catch(() => undefined); }}>Mở thư mục</button>
              <button type="button" className="chat-primary-button connect-close" onClick={onClose}>Xong</button>
            </div>
          </>
        ) : null}
        {phase === "error" ? (
          <>
            <p className="connect-warning" role="alert">{error}</p>
            <div className="connect-actions"><button type="button" className="chat-secondary-button" onClick={onClose}>Đóng</button><button type="button" className="chat-primary-button connect-close" onClick={() => { void start(); }}>Thử lại</button></div>
          </>
        ) : null}
      </section>
    </div>
  );
}
