import { VoiceRecorder } from '@/features/inbox/VoiceRecorder';
import { MediaHints } from '@/features/inbox/ReactionPicker';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { EmojiPicker } from '@/features/inbox/EmojiPicker';

// Browser speech recognition (not available in every webview); turns speech into text typed into the message box.
type Recognition = {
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
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};
const speechCtor = (): (new () => Recognition) | null => {
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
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
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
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
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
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
  return (
    <div className="conversation-chat-input-tools">
      <div className="conversation-chat-input-emoji-wrap">
        <button
          type="button"
          className="conversation-chat-input-tool"
          aria-label="Chọn emoji"
          aria-expanded={emojiOpen}
          disabled={disabled}
          onClick={() => {
            setEmojiOpen((value) => !value);
          }}
        >
          <Icon name="sticker" size={21} />
        </button>
        {!emojiOpen && !disabled && <MediaHints />}
        {emojiOpen && !disabled && (
          <EmojiPicker
            onPick={(emoji) => {
              onInsert(emoji);
              setEmojiOpen(false);
            }}
            onClose={() => setEmojiOpen(false)}
          />
        )}
      </div>
      {speechError && (
        <button type="button" className="speech-feedback" onClick={() => report('')}>
          {speechError} ×
        </button>
      )}
      {listening && (
        <span role="status" className="speech-feedback">
          Đang nghe…
        </span>
      )}
      <VoiceRecorder disabled={!!(disabled || attachDisabled || listening)} />
      {supportsSpeech && (
        <button
          type="button"
          className={'conversation-chat-input-tool' + (listening ? ' listening' : '')}
          aria-label={listening ? 'Dừng ghi âm' : 'Nói để nhập chữ'}
          aria-pressed={listening}
          title={listening ? 'Dừng nói' : 'Nói để nhập chữ (tiếng Việt)'}
          disabled={disabled}
          onClick={toggleMic}
        >
          Aa
        </button>
      )}
      <button
        type="button"
        className="conversation-chat-input-tool"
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
      <button
        type="button"
        className="conversation-chat-input-tool conversation-chat-input-tool-link"
        aria-label="Chèn liên kết"
        title="Chèn liên kết"
        disabled={disabled}
        onClick={() => {
          setEmojiOpen(false);
          setLinkOpen(true);
        }}
      >
        <Icon name="link" size={20} />
      </button>
      {linkOpen && (
        <dialog
          ref={dialog}
          className="key-dialog conversation-chat-dialog"
          aria-labelledby="chat-link-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <h2 id="chat-link-title">Chèn liên kết</h2>
          <p>Liên kết sẽ được chèn vào tin nhắn dưới dạng văn bản.</p>
          <label htmlFor="chat-link">Liên kết</label>
          <input
            id="chat-link"
            type="url"
            value={link}
            onChange={(event) => {
              setLink(event.target.value);
              setError('');
            }}
            placeholder="https://"
          />
          {error && (
            <p role="alert" className="conversation-chat-dialog-error">
              {error}
            </p>
          )}
          <div className="key-dialog-actions">
            <button type="button" className="chat-secondary-button" onClick={close}>
              Đóng
            </button>
            <button type="button" className="button button-primary" onClick={add}>
              Chèn
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
