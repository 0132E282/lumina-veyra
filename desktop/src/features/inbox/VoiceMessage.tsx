import { Icon } from '@/components/Icon';
import { useEffect, useMemo, useRef, useState } from 'react';

const BARS = 36;
const clock = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

/**
 * Tin nhắn thoại: nút phát, dạng sóng chạy theo tiến độ, thời lượng và nút tải về.
 * `src` có sẵn (bản xem trước đã lưu) thì phát luôn; chưa có thì `load` tải âm thanh về một đường dẫn tạm khi bấm phát.
 */
export function VoiceMessage({
  src,
  load,
  onDownload,
}: {
  src?: string;
  load?: () => Promise<string>;
  onDownload?: () => Promise<void>;
}) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const loaded = useRef<string | null>(null);
  const [url, setUrl] = useState<string | null>(src ?? null);
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [reason, setReason] = useState('');
  // Chiều cao các vạch cố định theo nội dung nguồn, giống sóng âm thật.
  const heights = useMemo(
    () => Array.from({ length: BARS }, (_, index) => 28 + ((index * 53 + (src?.length ?? 7) * 11) % 62)),
    [src],
  );
  useEffect(
    () => () => {
      audio.current?.pause();
      if (loaded.current) URL.revokeObjectURL(loaded.current);
    },
    [],
  );
  // Dải sóng chạy theo từng khung hình nhưng chỉ đụng tới DOM (đổi thuộc tính của vạch vừa đổi), không đặt lại state của React mỗi khung;
  // chữ thời gian chỉ cập nhật khi sang giây mới. Nhờ vậy lúc phát không dựng lại cả 36 vạch 60 lần mỗi giây.
  const bars = useRef<(HTMLElement | null)[]>([]);
  const lit = useRef(0);
  const second = useRef(-1);
  const paint = (current: number, total: number) => {
    const active = total > 0 ? Math.floor(Math.min(1, current / total) * BARS) : 0;
    if (active === lit.current) return;
    const [from, to] = active > lit.current ? [lit.current, active] : [active, lit.current];
    for (let index = from; index < to; index += 1) bars.current[index]?.toggleAttribute('data-on', index < active);
    lit.current = active;
  };
  useEffect(() => {
    if (state !== 'playing') return;
    let frame = 0;
    const tick = () => {
      const element = audio.current;
      if (element) {
        paint(element.currentTime, element.duration || length);
        const whole = Math.floor(element.currentTime);
        if (whole !== second.current) {
          second.current = whole;
          setTime(element.currentTime);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, length]);
  async function toggle() {
    const element = audio.current;
    if (state === 'playing') {
      element?.pause();
      return;
    }
    let source = url;
    if (!source) {
      if (!load) {
        setReason('Không có dữ liệu âm thanh.');
        setState('error');
        return;
      }
      setState('loading');
      try {
        source = await load();
        loaded.current = source;
        setUrl(source);
      } catch (error) {
        setReason(error instanceof Error ? error.message : 'Không tải được tin nhắn thoại.');
        setState('error');
        return;
      }
    }
    setReason('');
    setState('idle');
    requestAnimationFrame(() => {
      void audio.current?.play().catch(() => {
        setReason('Không phát được âm thanh này.');
        setState('error');
      });
    });
  }
  function renderPlaybackButton() {
    return (
      <button
        type="button"
        className="grid size-9 flex-none cursor-pointer place-items-center rounded-full border-0 bg-(--blue)! p-0! text-white! transition-transform duration-150 ease-out hover:scale-105 active:scale-95 motion-reduce:transition-none"
        aria-label={state === 'playing' ? 'Tạm dừng' : 'Phát tin nhắn thoại'}
        onClick={() => void toggle()}
        disabled={state === 'loading'}
      >
        {state === 'loading' ? (
          <span
            className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : state === 'playing' ? (
          <span className="flex gap-[3px]" aria-hidden="true">
            <i className="block h-3.5 w-[3px] rounded-[1px] bg-white" />
            <i className="block h-3.5 w-[3px] rounded-[1px] bg-white" />
          </span>
        ) : (
          <span
            className="ml-0.5 block size-0 border-y-[7px] border-l-[11px] border-y-transparent border-l-white"
            aria-hidden="true"
          />
        )}
      </button>
    );
  }
  function renderTime() {
    return (
      <span
        className={'flex-none text-xs tabular-nums ' + (state === 'error' ? 'text-[#f2767b]' : 'text-(--muted)')}
        role="timer"
        aria-label="Thời lượng"
        {...(state === 'error' && { title: reason })}
      >
        {state === 'playing' || time > 0
          ? clock(time)
          : length
            ? clock(length)
            : state === 'error'
              ? 'Thử lại'
              : 'Thoại'}
      </span>
    );
  }
  return (
    <div className="grid w-[min(300px,100%)] gap-1">
      <div className="flex items-center gap-2.5 py-0.5 text-(--ink)">
        {renderPlaybackButton()}
        <div className="flex h-8 min-w-0 flex-1 items-center gap-[2px]" aria-hidden="true">
          {heights.map((height, index) => (
            <i
              key={index}
              ref={(element) => {
                bars.current[index] = element;
              }}
              className="block w-[3px] flex-1 rounded-full bg-[#b8c2d4] transition-colors duration-150 data-[on]:bg-(--blue) dark:bg-[#4a4f5a]"
              style={{ height: `${height}%` }}
            />
          ))}
        </div>
        {renderTime()}
        {onDownload && (
          <button
            type="button"
            className="grid size-7 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-(--muted) hover:bg-(--blue-soft)! hover:text-(--blue)"
            aria-label="Tải về"
            title="Tải về"
            onClick={() => void onDownload().catch(() => setState('error'))}
          >
            <Icon name="download" size={16} />
          </button>
        )}
        {url && (
          <audio
            ref={audio}
            src={url}
            preload="metadata"
            onLoadedMetadata={(event) => setLength(event.currentTarget.duration || 0)}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onPlay={() => setState('playing')}
            onPause={() => setState('idle')}
            onEnded={() => {
              setState('idle');
              setTime(0);
              second.current = -1;
              paint(0, 1);
            }}
            onError={() => {
              setReason('Không phát được định dạng âm thanh này.');
              setState('error');
            }}
          />
        )}
      </div>
      {state === 'error' && reason && (
        <p className="m-0 text-xs text-[#f2767b]" role="alert">
          {reason}
        </p>
      )}
    </div>
  );
}
