import { Icon } from '@/components/Icon';
import { MediaContext } from '@/features/inbox/ReactionPicker';
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Nút công cụ vuông trên thanh soạn tin (emoji, ghi âm, tệp, liên kết); nơi dùng thêm cỡ chữ (text-[22px]! hoặc text-[21px]!) và màu chữ.
// Dấu "!" để thắng quy tắc nút toàn cục chưa nằm trong layer.
export const toolButton =
  'grid size-8 min-h-8! cursor-pointer place-items-center rounded-md! border-0! bg-transparent! p-0! font-normal! enabled:hover:bg-[#eff6ff]! enabled:hover:text-[#0068ff]! aria-expanded:bg-(--blue-soft)! aria-expanded:text-(--blue)! disabled:opacity-55 dark:text-(--muted)! dark:enabled:hover:text-[#0068ff]! dark:aria-expanded:text-(--blue)!';

export function VoiceRecorder({ disabled }: { disabled: boolean }) {
  const target = useContext(MediaContext);
  if (
    !target ||
    !navigator.mediaDevices?.getUserMedia ||
    !('MediaRecorder' in globalThis) ||
    !MediaRecorder.isTypeSupported?.('audio/mp4')
  )
    return null;
  return <RecordingControls disabled={disabled} send={target.send} />;
}

function RecordingControls({ disabled, send }: { disabled: boolean; send: (files: File[]) => void }) {
  const session = useRef<AbortController | null>(null);
  // Bấm gửi ngay khi đang ghi: dừng ghi rồi gửi luôn đoạn vừa ghi, không qua bước nghe lại.
  const sendOnStop = useRef(false);
  // Thanh ghi âm vẽ vào khung ô soạn tin (data-composer-box) để phủ đúng hàng nhập tin, dù nút ghi âm nằm trong cụm công cụ hẹp.
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    setHost(anchor.current?.closest('[data-composer-box]') ?? null);
  }, []);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const [clip, setClip] = useState<{ file: File; url: string } | null>(null);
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
    setRecorder(null);
    setStatus('');
    setClip(null);
    setSeconds(0);
    sendOnStop.current = false;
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
        const immediate = sendOnStop.current;
        reset();
        if (!file.size || file.size > 1024 * 1024) return setStatus('Hãy ghi lại đoạn ngắn hơn.');
        if (immediate) return send([file]);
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
      <>
        <span ref={anchor} className="hidden" aria-hidden="true" />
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
      </>
    );
  const clock = (value: number) => `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  const shell =
    'absolute inset-x-0 bottom-0 z-[8] flex h-[60px] items-center gap-2.5 bg-(--surface) px-3 text-(--ink) [font-variant-numeric:tabular-nums]';
  const sendButton =
    'grid size-11 flex-none cursor-pointer place-items-center rounded-full border-2 border-(--blue) bg-(--raised)! p-0! text-(--blue)! hover:bg-(--blue-soft)! disabled:cursor-not-allowed disabled:opacity-60';
  const cancelButton =
    'grid size-8 flex-none cursor-pointer place-items-center rounded-full border-0 bg-(--blue)! p-0! text-lg! leading-none text-white! hover:opacity-90';
  const bar = (
    <div role="group" aria-label="Ghi tin nhắn thoại" className={shell}>
      {status && (
        <>
          <span role="status" className="min-w-0 flex-1 text-sm text-[#b42318]">
            {status}
          </span>
          <button type="button" className={cancelButton} aria-label="Đóng" onClick={reset}>
            ×
          </button>
        </>
      )}
      {recorder && (
        <>
          <div className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-full bg-(--blue) pr-2.5 pl-1.5 text-white">
            <button
              type="button"
              className="grid size-8 flex-none cursor-pointer place-items-center rounded-full border-0 bg-white! p-0!"
              aria-label="Dừng và nghe lại"
              title="Dừng và nghe lại"
              onClick={() => {
                if (recorder.state === 'recording') recorder.stop();
              }}
            >
              <span className="size-3 rounded-[2px] bg-(--blue)" aria-hidden="true" />
            </button>
            <span className="flex h-6 min-w-0 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden="true">
              {Array.from({ length: 96 }, (_, index) => (
                <i
                  key={index}
                  className="block w-[3px] flex-none origin-center rounded-full bg-white/80 will-change-transform motion-safe:animate-[voice-bar_1s_ease-in-out_infinite] motion-reduce:scale-y-50"
                  style={{ animationDelay: `${(index * 83) % 700}ms`, height: `${30 + ((index * 37) % 70)}%` }}
                />
              ))}
            </span>
            <span
              role="timer"
              aria-label="Thời gian ghi âm"
              className="flex-none rounded-full bg-white px-2.5 py-0.5 text-sm font-semibold text-(--blue)"
            >
              {clock(seconds)}
            </span>
          </div>
          <button
            type="button"
            className={sendButton}
            aria-label="Gửi ngay"
            title="Gửi ngay"
            onClick={() => {
              sendOnStop.current = true;
              if (recorder.state === 'recording') recorder.stop();
            }}
          >
            <Icon name="plane" size={20} />
          </button>
          <button type="button" className={cancelButton} aria-label="Hủy ghi âm" title="Hủy" onClick={reset}>
            ×
          </button>
        </>
      )}
      {clip && (
        <>
          <audio controls src={clip.url} aria-label="Nghe lại" className="h-11 min-w-0 flex-1" />
          <button
            type="button"
            className={sendButton}
            aria-label="Gửi"
            title="Gửi"
            disabled={disabled}
            onClick={() => {
              send([clip.file]);
              reset();
            }}
          >
            <Icon name="plane" size={20} />
          </button>
          <button type="button" className={cancelButton} aria-label="Hủy ghi âm" title="Hủy" onClick={reset}>
            ×
          </button>
        </>
      )}
    </div>
  );
  return (
    <>
      <span ref={anchor} className="hidden" aria-hidden="true" />
      {host ? createPortal(bar, host) : bar}
    </>
  );
}
