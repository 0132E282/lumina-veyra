// Nói chuyện với Lumina: không có ô chat, chỉ có logo rung theo giọng và nút đính kèm tệp.
import { speech, useAgentProfile } from '@/features/chat/agent-profile';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { VoiceDots } from '@/features/chat/VoiceDots';
import { speechCtor, type Recognition } from '@/features/inbox/ChatInputTools';

const PAUSE_MS = 1300;
function speechProblem(code: string) {
  const hint =
    code === 'not-allowed'
      ? 'Bản chạy thử chưa được cấp quyền giọng nói, hãy mở bằng ứng dụng Lumina Veyra (.app).'
      : code === 'service-not-allowed'
        ? 'Bật Đọc chính tả (Dictation) trong Cài đặt hệ thống → Bàn phím, rồi mở lại app.'
        : code === 'language-not-supported'
          ? 'Máy chưa có tiếng Việt cho đọc chính tả: thêm trong Cài đặt hệ thống → Bàn phím.'
          : 'Kiểm tra micro rồi thử lại.';
  return `${hint} (${code})`;
}
const round =
  'grid size-14 cursor-pointer place-items-center rounded-full border border-(--line) bg-(--surface) text-(--ink) shadow-[0_6px_20px_#19396714] transition-transform hover:scale-105';

export function VoiceMode({
  busy,
  progress,
  answer,
  files,
  onSay,
  onAttach,
  onClose,
}: {
  busy: boolean;
  progress: string;
  /** Câu trả lời mới trong lúc đang nói chuyện; rỗng khi chưa có. */
  answer: string;
  files: React.ReactNode;
  onSay: (text: string) => void;
  onAttach: () => void;
  onClose: () => void;
}) {
  const agent = useAgentProfile();
  const [heard, setHeard] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [problem, setProblem] = useState('');
  // Đổi số này để mở lại bộ nhận giọng sau khi lỗi.
  const [attempt, setAttempt] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const volume = useRef(0);
  const say = useRef(onSay);
  say.current = onSay;
  // Không nghe khi AI đang làm hoặc đang đọc, để máy không tự nghe lại chính nó.
  const listening = !busy && !speaking;

  // Âm lượng micro ghi thẳng vào ref và biến CSS, không vẽ lại cả cây theo từng khung hình.
  useEffect(() => {
    let frame = 0;
    let eased = 0;
    let stopped = false;
    let context: AudioContext | null = null;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((opened) => {
        stream = opened;
        if (stopped) return opened.getTracks().forEach((track) => track.stop());
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(opened).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const draw = () => {
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const value of samples) sum += (value - 128) ** 2;
          const level = Math.min(1, Math.sqrt(sum / samples.length) / 40);
          volume.current = level;
          // Logo đi theo giá trị đã làm mượt để không rung giật.
          eased += (level - eased) * (level > eased ? 0.12 : 0.04);
          stage.current?.style.setProperty('--level', eased.toFixed(3));
          frame = requestAnimationFrame(draw);
        };
        draw();
      })
      .catch(() => setProblem('Không mở được micro. Kiểm tra quyền micro của Lumina Veyra.'));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      void context?.close();
    };
  }, []);

  useEffect(() => {
    if (!listening) return;
    const Ctor = speechCtor();
    if (!Ctor) return setProblem('Máy này chưa hỗ trợ nhận giọng nói trong app.');
    let text = '';
    let timer = 0;
    let active = true;
    const mic: Recognition = new Ctor();
    mic.lang = 'vi-VN';
    mic.continuous = true;
    mic.interimResults = true;
    mic.onresult = (event) => {
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        if (!result) continue;
        if (result.isFinal) text += result[0].transcript.trim() + ' ';
        else interim += result[0].transcript;
      }
      setHeard((text + interim).trim());
      clearTimeout(timer);
      // Ngừng nói một lúc thì coi là xong câu.
      timer = window.setTimeout(() => {
        const sentence = (text + interim).trim();
        if (!sentence) return;
        active = false;
        mic.stop();
        say.current(sentence);
      }, PAUSE_MS);
    };
    mic.onend = () => {
      // Trình nhận giọng tự tắt sau một lúc im lặng: mở lại.
      if (active) window.setTimeout(() => active && mic.start(), 300);
    };
    mic.onerror = (event) => {
      // Im lặng lâu hoặc bị ngắt là chuyện thường: onend sẽ mở lại.
      const code = event?.error ?? 'start';
      if (code === 'no-speech' || code === 'aborted') return;
      active = false;
      setProblem(speechProblem(code));
    };
    try {
      mic.start();
    } catch {
      mic.onerror();
    }
    return () => {
      active = false;
      clearTimeout(timer);
      mic.onresult = mic.onend = mic.onerror = null;
      mic.stop();
    };
  }, [listening, attempt]);

  useEffect(() => {
    if (!answer || busy || !('speechSynthesis' in window)) return;
    // Đọc chữ, bỏ ký hiệu định dạng và đường link.
    const utterance = speech(answer.replace(/https?:\/\/\S+/g, ' ').replace(/[*#`_>]/g, ''), agent);
    utterance.onend = utterance.onerror = () => setSpeaking(false);
    setHeard('');
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
    return () => {
      utterance.onend = utterance.onerror = null;
      window.speechSynthesis.cancel();
      setSpeaking(false);
    };
  }, [answer, busy]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const mode = busy ? 'busy' : speaking ? 'speaking' : 'listening';
  const voiceState = {
    busy: { label: 'Đang suy nghĩ', text: progress },
    speaking: { label: 'Đang trả lời', text: answer || 'Bạn cứ nói, ngừng một chút là gửi.' },
    listening: { label: 'Đang nghe', text: heard || 'Bạn cứ nói, ngừng một chút là gửi.' },
  }[mode];
  const state = problem ? 'Chưa nghe được' : voiceState.label;
  const text = problem || voiceState.text;

  function renderVoiceStatus() {
    return (
      <div className="flex flex-col items-center gap-3 text-center" aria-live="polite">
        <span className="flex items-center gap-2 rounded-full border border-(--line) bg-(--surface) px-3.5 py-1.5 text-sm text-(--muted)">
          <span
            className={
              'size-2 rounded-full ' +
              (problem ? 'bg-[#f59e0b]' : 'animate-pulse bg-[#d946ef] motion-reduce:animate-none')
            }
          />
          {state}
        </span>
        <p
          className={
            'm-0 max-h-44 overflow-y-auto leading-relaxed text-balance ' +
            (problem ? 'max-w-[440px] text-[15px] text-(--muted)' : 'max-w-[600px] text-xl text-(--ink)')
          }
        >
          {text}
        </p>
        {problem && (
          <button
            type="button"
            className="cursor-pointer rounded-full border-0 bg-(--blue-soft) px-4 py-2 text-sm font-semibold text-(--blue)"
            onClick={() => {
              setProblem('');
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={stage}
      role="dialog"
      aria-label="Nói chuyện với Lumina"
      className="fixed inset-0 z-[1000] flex flex-col items-center bg-[color-mix(in_srgb,var(--surface)_96%,transparent)] bg-[radial-gradient(60%_50%_at_50%_38%,#d946ef14,transparent_70%)] px-6 pt-6 pb-10 backdrop-blur-3xl"
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-7">
        <div className="flex w-full flex-none flex-col items-center gap-4">
          <img
            className={
              'relative size-36 scale-[calc(1+var(--level,0)*0.18)] object-contain drop-shadow-[0_8px_24px_#d946ef55] motion-reduce:scale-100 ' +
              (busy || speaking ? 'animate-pulse' : '')
            }
            src={agent.avatar}
            alt=""
          />
          <VoiceDots level={volume} />
        </div>
        {renderVoiceStatus()}
      </div>
      {files}
      <div className="flex flex-none items-center gap-5 pt-4">
        <button type="button" className={round} aria-label="Tải tệp lên" title="Tải tệp lên" onClick={onAttach}>
          <Icon name="plus" size={22} />
        </button>
        <button
          type="button"
          className={round + ' border-transparent! bg-[#ef4444]! text-white!'}
          aria-label="Kết thúc nói chuyện"
          title="Kết thúc (Esc)"
          onClick={onClose}
        >
          <Icon name="close" size={22} />
        </button>
      </div>
    </div>
  );
}
