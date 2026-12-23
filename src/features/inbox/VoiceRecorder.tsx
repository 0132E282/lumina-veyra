import { useContext, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { MediaContext } from '@/features/inbox/ReactionPicker';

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
      const tick = window.setInterval(() => setSeconds((s) => s + 1), 1000);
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
        className="conversation-chat-input-tool"
        title="Ghi tin nhắn thoại"
        aria-label="Ghi tin nhắn thoại"
        disabled={disabled}
        onClick={record}
      >
        <Icon name="mic" size={20} />
      </button>
    );
  return (
    <div className="voice-bar">
      <button type="button" aria-label="Hủy ghi âm" onClick={reset}>
        ×
      </button>
      {status && <span role="status">{status}</span>}
      {recorder && (
        <>
          <span>●　00:{String(seconds).padStart(2, '0')}</span>
          <button
            type="button"
            aria-label="Dừng và nghe lại"
            onClick={() => {
              if (recorder.state === 'recording') recorder.stop();
            }}
          >
            ■
          </button>
        </>
      )}
      {clip && (
        <>
          <audio controls src={clip.url} aria-label="Nghe lại" />
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              send([clip.file]);
              reset();
            }}
          >
            Gửi
          </button>
        </>
      )}
    </div>
  );
}
