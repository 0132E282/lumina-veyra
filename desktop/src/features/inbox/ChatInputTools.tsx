import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { ComposerVeyraActive } from '@/features/inbox/ComposerPopupContext';
import { EmojiPicker } from '@/features/inbox/EmojiPicker';
import { MediaHints } from '@/features/inbox/ReactionPicker';
import { VoiceRecorder, toolButton } from '@/features/inbox/VoiceRecorder';
import { useContext, useEffect, useRef, useState } from 'react';

// Browser speech recognition (not available in every webview); turns speech into text typed into the message box.
export type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        resultIndex: number;
        results: { isFinal: boolean; 0: { transcript: string }; length: number }[];
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
};
const speechFeedback = 'rounded-lg! bg-(--blue-soft)! px-[9px]! py-[5px]! text-[13px]! text-(--blue)!';

export const speechCtor = (): (new () => Recognition) | null => {
  const win = window as Window & {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
};

// Emoji, attach and link buttons above the message box; the same toolbar for every channel. Text is handed back through onInsert.
export function ChatInputTools({
  disabled,
  attachDisabled,
  attachTitle = 'Gửi tệp',
  onInsert,
  onAttach,
}: {
  disabled: boolean;
  attachDisabled: boolean;
  attachTitle?: string;
  onInsert: (text: string) => void;
  onAttach: () => void;
}) {
  const insert = useRef(onInsert);
  insert.current = onInsert;
  const [speechError, report] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const veyraActive = useContext(ComposerVeyraActive);
  useEffect(() => {
    if (veyraActive) setEmojiOpen(false);
  }, [veyraActive]);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const away = (event: MouseEvent) => {
      if (!more.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [moreOpen]);
  const supportsSpeech = speechCtor() !== null;
  useEffect(
    () => () => {
      const mic = recognition.current;
      if (mic) {
        mic.onresult = null;
        mic.onend = null;
        mic.onerror = null;
        mic.stop();
      }
    },
    [disabled],
  );
  useEffect(() => {
    if (disabled) {
      setListening(false);
      recognition.current = null;
    }
  }, [disabled]);
  function toggleMic() {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const next = new Ctor();
    next.lang = 'vi-VN';
    next.continuous = true;
    next.interimResults = false;
    report('');
    next.onresult = (event) => {
      const parts: string[] = [];
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        if (result?.isFinal) parts.push(result[0].transcript.trim());
      }
      if (parts.length) insert.current(parts.join(' ') + ' ');
    };
    next.onend = () => {
      setListening(false);
      recognition.current = null;
    };
    next.onerror = () => {
      next.onend?.();
      report('Không nhận được giọng nói. Kiểm tra quyền micro và thử lại.');
    };
    recognition.current = next;
    try {
      next.start();
      setListening(true);
    } catch {
      next.onerror?.();
    }
  }
  useEffect(() => {
    if (linkOpen && !dialog.current?.open) dialog.current?.showModal();
  }, [linkOpen]);
  function close() {
    dialog.current?.close();
    setLinkOpen(false);
    setError('');
    setLink('');
  }
  function add() {
    try {
      const url = new URL(link.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
      onInsert(url.href);
      close();
    } catch {
      setError('Nhập liên kết http hoặc https hợp lệ.');
    }
  }
  function renderComposeButtons() {
    return (
      <div data-emoji-wrap className="relative group-has-[[data-media-hints]]/toolbar:static">
        <button
          type="button"
          className={toolButton + ' text-[22px]! text-[#1d2939]!'}
          aria-label="Chọn emoji"
          {...(veyraActive && { title: 'Kết thúc lệnh Veyra để chọn biểu cảm' })}
          aria-expanded={emojiOpen && !veyraActive}
          disabled={disabled || veyraActive}
          onClick={() => {
            setEmojiOpen((value) => !value);
          }}
        >
          <Icon name="sticker" size={21} />
        </button>
        {!emojiOpen && !disabled && !veyraActive && <MediaHints />}
        {emojiOpen && !disabled && !veyraActive && (
          <EmojiPicker
            onPick={(emoji) => {
              onInsert(emoji);
              setEmojiOpen(false);
            }}
            onClose={() => setEmojiOpen(false)}
          />
        )}
      </div>
    );
  }
  function renderMoreActions() {
    return (
      <div ref={more} className="relative">
        <button
          type="button"
          className={toolButton + ' text-[#1d2939]!'}
          aria-label="Thêm công cụ"
          title="Thêm"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          disabled={disabled}
          onClick={() => {
            setEmojiOpen(false);
            setMoreOpen((value) => !value);
          }}
        >
          <Icon name="more" size={20} />
        </button>
        {moreOpen && (
          <div
            role="menu"
            className="absolute bottom-full left-0 z-30 mb-1.5 grid min-w-[190px] gap-0.5 rounded-xl border border-(--line) bg-white p-1.5 shadow-[0_10px_30px_rgba(16,24,40,.16)] dark:bg-(--surface)"
          >
            <button
              type="button"
              role="menuitem"
              className="flex cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-sm text-(--ink) hover:bg-(--blue-soft)"
              onClick={() => {
                setMoreOpen(false);
                setLinkOpen(true);
              }}
            >
              <Icon name="link" size={17} />
              Chèn liên kết
            </button>
            {supportsSpeech && !listening && (
              <button
                type="button"
                role="menuitem"
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-sm text-(--ink) hover:bg-(--blue-soft)"
                onClick={() => {
                  setMoreOpen(false);
                  toggleMic();
                }}
              >
                <span className="grid w-[17px] place-items-center text-[15px] font-semibold" aria-hidden="true">
                  Aa
                </span>
                Nói để nhập chữ
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  function renderLinkDialog() {
    return (
      linkOpen && (
        <dialog
          ref={dialog}
          className={ui.dialog}
          aria-labelledby="chat-link-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <h2 id="chat-link-title">Chèn liên kết</h2>
          <p className="text-sm leading-normal text-[#475467]">Liên kết sẽ được chèn vào tin nhắn dưới dạng văn bản.</p>
          <label className="mt-4 mb-1.5 block text-sm font-semibold text-[#344054]" htmlFor="chat-link">
            Liên kết
          </label>
          <input
            id="chat-link"
            className="w-full max-w-full rounded-lg border border-[#d0d5dd] p-2.5 text-sm dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)"
            type="url"
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setError('');
            }}
            placeholder="https://"
          />
          {error && (
            <p role="alert" className="text-sm leading-normal text-[#b42318]">
              {error}
            </p>
          )}
          <div className={ui.dialogActions + ' mt-5 gap-2.5!'}>
            <button type="button" className={ui.btnSecondary} onClick={close}>
              Đóng
            </button>
            <button type="button" className={ui.btnPrimary} onClick={add}>
              Chèn
            </button>
          </div>
        </dialog>
      )
    );
  }
  return (
    <div className="relative flex items-center gap-2.5 group-has-[[data-media-hints]]/toolbar:static dark:bg-(--surface) dark:text-(--ink)">
      {renderComposeButtons()}
      {speechError && (
        <button
          type="button"
          className={speechFeedback + ' min-h-[38px]! cursor-pointer border-0 font-semibold'}
          onClick={() => report('')}
        >
          {speechError} ×
        </button>
      )}
      {listening && (
        <span role="status" className={speechFeedback}>
          Đang nghe…
        </span>
      )}
      <VoiceRecorder disabled={!!(disabled || attachDisabled || listening)} />
      {supportsSpeech && listening && (
        <button
          type="button"
          className={
            toolButton + ' text-[22px]! text-[#d92d20]! motion-safe:animate-[mic-pulse_1.2s_ease-in-out_infinite]'
          }
          aria-label="Dừng ghi âm"
          aria-pressed
          title="Dừng nói"
          disabled={disabled}
          onClick={toggleMic}
        >
          Aa
        </button>
      )}
      <button
        type="button"
        className={toolButton + ' text-[22px]! text-[#1d2939]!'}
        aria-label="Gửi tệp"
        title={attachTitle}
        disabled={attachDisabled}
        onClick={() => {
          setEmojiOpen(false);
          onAttach();
        }}
      >
        <Icon name="paperclip" size={20} />
      </button>
      {renderMoreActions()}
      {renderLinkDialog()}
    </div>
  );
}
