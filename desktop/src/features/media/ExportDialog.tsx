import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/features/ai/luminaCli';
import { blobToBase64 } from '@/features/media/gen';
import type { VideoProject } from '@/project';
import { useEffect, useState } from 'react';

interface ExportPoll {
  status: 'running' | 'done' | 'error';
  error: string | null;
  done: number;
  total: number;
  path: string | null;
}

const actions = 'mt-4 flex justify-end gap-2';
const primary =
  'min-h-10 cursor-pointer rounded-[5px] border border-(--blue) bg-(--blue) px-[18px] text-base leading-tight font-[650] text-white disabled:cursor-not-allowed disabled:border-[#e8ebf1] disabled:bg-[#e8ebf1] disabled:text-[#9da49b]';

export function ExportDialog({ project, onClose }: { project: VideoProject; onClose: () => void }) {
  const clips = (project.scenes ?? []).filter((scene) => scene.video);
  const total = (project.scenes ?? []).length;
  const [phase, setPhase] = useState<'ready' | 'running' | 'done' | 'error'>('ready');
  const [progress, setProgress] = useState({ done: 0, total: clips.length });
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && phase !== 'running') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, phase]);

  async function start() {
    setPhase('running');
    setError(null);
    try {
      const requestId = crypto.randomUUID();
      const payload = await Promise.all(
        clips.map(async (scene) => ({ data: await blobToBase64(scene.video as Blob) })),
      );
      // The clips travel in the request itself, so this uses the route with the larger body limit.
      await requestLuminaCli(
        'video_export_start',
        { requestId, title: project.title, aspectRatio: project.aspectRatio, clips: payload },
        5 * 60_000,
        '/v1/video-export',
      );
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        const poll = (await requestLuminaCli('video_export_poll', { requestId })) as ExportPoll;
        setProgress({ done: poll.done, total: poll.total });
        if (poll.status === 'error') throw new Error(poll.error ?? 'Xuất video không thành công.');
        if (poll.status === 'done') {
          setPath(poll.path);
          setPhase('done');
          return;
        }
      }
    } catch (reason) {
      setError(
        typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : 'Xuất video không thành công.',
      );
      setPhase('error');
    }
  }

  return (
    <div
      className={ui.overlay}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && phase !== 'running') onClose();
      }}
    >
      <section
        className="w-[min(100%,460px)] rounded-[14px] border border-(--line) bg-white p-[22px] shadow-[0_18px_54px_rgba(20,30,60,.24)] dark:bg-(--surface) dark:text-(--ink) [&_h2]:m-0 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:text-(--ink)"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
      >
        <h2 id="export-title">Xuất video</h2>
        {phase === 'ready' ? (
          <>
            <p className="m-0 mb-3.5 text-[13.5px] leading-[1.55] text-[#5d6575]">
              Ghép {clips.length}/{total} video đã tạo theo thứ tự thành một tệp MP4 ({project.aspectRatio}). Video chưa
              tạo sẽ bị bỏ qua. Tệp lưu vào thư mục Movies/Videos của bạn, trong mục "Lumina Veyra". Cần ffmpeg trên
              máy.
            </p>
            <div className={actions}>
              <button type="button" className={ui.btnSecondary} onClick={onClose}>
                Hủy
              </button>
              <button
                type="button"
                className={primary}
                onClick={() => {
                  void start();
                }}
              >
                Xuất video
              </button>
            </div>
          </>
        ) : null}
        {phase === 'running' ? (
          <p className="m-0 mt-2 flex items-center gap-2 text-[12.5px] text-[#5d6575]">
            <span
              className="size-3.5 animate-[spin_.8s_linear_infinite] rounded-full border-2 border-[#d6def0] border-t-(--blue) motion-reduce:animate-none"
              aria-hidden="true"
            />{' '}
            Đang xử lý clip {Math.min(progress.done + 1, progress.total)}/{progress.total}…
          </p>
        ) : null}
        {phase === 'done' ? (
          <>
            <p className="m-0 mb-3.5 text-[13.5px] leading-[1.55] text-[#5d6575]">Đã xuất xong. Tệp nằm ở:</p>
            <p className="m-0 mb-2 rounded-lg bg-[#f3f5f9] px-2.5 py-2 text-[12.5px] break-all text-[#3d4556] select-all">
              {path}
            </p>
            <div className={actions}>
              <button
                type="button"
                className={ui.btnSecondary}
                onClick={() => {
                  if (path) void requestLuminaCli('reveal_export', { path }).catch(() => undefined);
                }}
              >
                Mở thư mục
              </button>
              <button type="button" className={primary} onClick={onClose}>
                Xong
              </button>
            </div>
          </>
        ) : null}
        {phase === 'error' ? (
          <>
            <p
              className="m-0 mb-3 rounded-lg border border-[#f0d9a8] bg-[#fff8e8] px-2.5 py-2 text-[13px] text-[#7a5b14]"
              role="alert"
            >
              {error}
            </p>
            <div className={actions}>
              <button type="button" className={ui.btnSecondary} onClick={onClose}>
                Đóng
              </button>
              <button
                type="button"
                className={primary}
                onClick={() => {
                  void start();
                }}
              >
                Thử lại
              </button>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
