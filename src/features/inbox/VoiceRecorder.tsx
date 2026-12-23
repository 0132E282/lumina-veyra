import { useContext, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { MediaContext } from '@/features/inbox/ReactionPicker';

// Nút công cụ vuông trên thanh soạn tin (emoji, ghi âm, tệp, liên kết); nơi dùng thêm cỡ chữ (text-[22px]! hoặc text-[21px]!) và màu chữ.
// Dấu "!" để thắng quy tắc nút toàn cục chưa nằm trong layer.
export const toolButton = 'grid size-8 min-h-8! cursor-pointer place-items-center rounded-md! border-0! bg-transparent! p-0! font-normal! enabled:hover:bg-[#eff6ff]! enabled:hover:text-[#0068ff]! aria-expanded:bg-(--blue-soft)! aria-expanded:text-(--blue)! disabled:opacity-55 dark:text-(--muted)! dark:enabled:hover:text-[#0068ff]! dark:aria-expanded:text-(--blue)!';

export function VoiceRecorder({ disabled }: { disabled: boolean }) {
  const target = useContext(MediaContext);
  if (
    !target ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined' ||
    !MediaRecorder.isTypeSupported?.('audio/mp4')
  )
    return null;
  return <RecordingControls disabled={disabled} send={target.send} />;
}

function RecordingControls({ disabled, send }: { disabled: boolean; send: (files: File[]) => void }) {
  const session = useRef<AbortController | null>(null);
  const [recorder, setRecorder] = useState<MediaRecorder>();
  const [clip, setClip] = useState<{ file: File; url: string }>();
  const [status, setStatus] = useState('');
  const [seconds, setSeconds] = useState(0);
  useEffect(() => () => session.current?.abort(), []);
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );
  function reset() {
    session.current?.abort();
    session.current = null;
    setRecorder(undefined);
    setStatus('');
    setClip(undefined);
    setSeconds(0);
  }
  async function record() {
    const job = new AbortController();
    session.current = job;
    setStatus('Đang mở mic…');
    function fail() {
      if (job.signal.aborted) return;
      reset();
      setStatus('Không ghi được âm thanh. Kiểm tra quyền mic.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const release = () => stream.getTracks().forEach((track) => track.stop());
      if (job.signal.aborted) return release();
      job.signal.addEventListener('abort', release, { once: true });
      const mic = new MediaRecorder(stream, { mimeType: 'audio/mp4', audioBitsPerSecond: 64000 });
      const chunks: Blob[] = [];
      mic.ondataavailable = (event) => chunks.push(event.data);
      mic.onerror = fail;
      mic.onstop = () => {
        if (job.signal.aborted) return;
        const file = new File(chunks, 'voice.m4a', { type: 'audio/mp4' });
        reset();
        if (!file.size || file.size > 1024 * 1024) return setStatus('Hãy ghi lại đoạn ngắn hơn.');
        setClip({ file, url: URL.createObjectURL(file) });
      };
      mic.start();
      const tick = window.setInterval(() => setSeconds((seconds) => seconds + 1), 1000);
      const end = window.setTimeout(() => {
        if (mic.state === 'recording') mic.stop();
      }, 50000);
      job.signal.addEventListener(
        'abort',
        () => {
          clearInterval(tick);
          clearTimeout(end);
        },
        { once: true },
      );
      setRecorder(mic);
      setStatus('');
    } catch {
      fail();
    }
  }

  if (!status && !recorder && !clip)
    return (
      <button
        type="button"
        className={toolButton + ' text-[22px]! text-[#1d2939]!'}
        title="Ghi tin nhắn thoại"
        aria-label="Ghi tin nhắn thoại"
        disabled={disabled}
        onClick={record}
      >
        <Icon name="mic" size={20} />
      </button>
    );
  const clock = (value: number) => `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  const ghost = 'inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--line) bg-(--surface)! px-3 text-sm font-medium text-(--ink)! hover:bg-(--raised)!';
  return (
    <div role="group" aria-label="Ghi tin nhắn thoại" className="absolute bottom-full left-2 z-[8] mb-3.5 w-[min(380px,calc(100%-16px))] rounded-2xl border border-(--line) bg-(--surface) p-3 text-(--ink) shadow-[0_12px_36px_#10182826] [font-variant-numeric:tabular-nums]">
      {status && (
        <div className="flex items-center gap-2.5">
          <span role="status" className="min-w-0 flex-1 text-sm text-[#b42318]">{status}</span>
          <button type="button" className={ghost} onClick={reset}>Đóng</button>
        </div>
      )}
      {recorder && (
        <>
          <div className="flex items-center gap-2.5">
            <span className="size-2.5 flex-none rounded-full bg-[#d92d20] motion-safe:animate-[mic-pulse_1.2s_ease-in-out_infinite]" aria-hidden="true" />
            <strong className="text-[15px] font-semibold" role="timer" aria-label="Thời gian ghi âm">{clock(seconds)}</strong>
            <span className="text-xs text-(--muted)">/ 0:50</span>
            <span className="ml-auto flex h-7 items-center gap-[3px]" aria-hidden="true">
              {Array.from({ length: 22 }, (_, index) => <i key={index} className="block h-full w-[3px] origin-center rounded-full bg-(--blue) motion-safe:animate-[voice-bar_1s_ease-in-out_infinite] motion-reduce:scale-y-50" style={{ animationDelay: `${(index * 83) % 700}ms` }} />)}
            </span>
          </div>
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-(--raised)" aria-hidden="true"><div className="h-full rounded-full bg-[#d92d20] transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, (seconds / 50) * 100)}%` }} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className={ghost} aria-label="Hủy ghi âm" onClick={reset}>Hủy</button>
            <button type="button" className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--blue) bg-(--blue)! px-3.5 text-sm font-semibold text-white!" aria-label="Dừng và nghe lại" onClick={() => { if (recorder.state === 'recording') recorder.stop(); }}><span aria-hidden="true" className="size-2.5 rounded-[2px] bg-white" />Dừng</button>
          </div>
        </>
      )}
      {clip && (
        <>
          <p className="m-0 mb-2 text-[13px] font-medium text-(--muted)">Nghe lại trước khi gửi</p>
          <audio controls src={clip.url} aria-label="Nghe lại" className="block h-10 w-full" />
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className={ghost} aria-label="Hủy ghi âm" onClick={reset}>Hủy</button>
            <button type="button" className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--blue) bg-(--blue)! px-3.5 text-sm font-semibold text-white! disabled:cursor-not-allowed disabled:opacity-60" disabled={disabled} onClick={() => { send([clip.file]); reset(); }}><Icon name="plane" size={16} />Gửi</button>
          </div>
        </>
      )}
    </div>
  );
}
