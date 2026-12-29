import { ui } from '@/components/ui';
import { invoke, listen } from '@/shared/cliBridge';
import { useEffect, useRef, useState } from 'react';

const PIN_LENGTH = 6;

type PinResult = { slot: string; ok: boolean; reason?: string };

const messages: Record<string, string> = {
  'no-dialog':
    'Chưa thấy hộp thoại nhập PIN trên trang. Hãy mở chat mã hóa của tài khoản này trong Trình duyệt Lumina rồi thử lại.',
  rejected: 'Messenger không nhận mã PIN này. Kiểm tra lại mã.',
};

// The PIN lives only in this input: it is sent once to the page, cleared right away and never stored.
export function MessengerPinForm({ slot, align = 'center' }: { slot: string; align?: 'center' | 'start' }) {
  const center = align === 'center';
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  const valid = pin.length === PIN_LENGTH;
  const submit = async (candidate?: string) => {
    const value = candidate ?? pin;
    if (value.length !== PIN_LENGTH || sending) return;
    setSending(true);
    setResult(null);
    let off = () => {};
    let timer = 0;
    const reply = new Promise<{ ok: boolean; text: string }>((resolve) => {
      timer = window.setTimeout(
        () => resolve({ ok: false, text: 'Chưa nhận được phản hồi từ trang Messenger.' }),
        12000,
      );
      void listen<PinResult>('messenger-pin', ({ payload }) => {
        if (payload?.slot !== slot) return;
        resolve(
          payload.ok
            ? { ok: true, text: 'Đã khôi phục. Tin nhắn sẽ đồng bộ về trong ít giây.' }
            : { ok: false, text: messages[payload.reason ?? ''] ?? 'Messenger không nhận mã PIN này.' },
        );
      }).then((unlisten) => {
        off = unlisten;
      });
    });
    const stop = () => {
      window.clearTimeout(timer);
      off();
    };
    cancel.current = stop;
    try {
      await invoke('messenger_enter_pin', { slot, pin: value });
    } catch (failure) {
      stop();
      cancel.current = null;
      setPin('');
      setSending(false);
      setResult({
        ok: false,
        text: typeof failure === 'string' ? failure : 'Không gửi được mã PIN tới trang Messenger.',
      });
      return;
    }
    setPin('');
    const outcome = await reply;
    stop();
    cancel.current = null;
    setSending(false);
    setResult(outcome);
  };
  if (!open)
    return (
      <div className={center ? 'flex justify-center' : 'flex justify-start'}>
        <button type="button" className={ui.btnSecondary} onClick={() => setOpen(true)}>
          Nhập mã PIN
        </button>
      </div>
    );
  function renderPinActions() {
    return (
      <div className={`flex flex-wrap items-center gap-2 ${center ? 'justify-center' : 'justify-start'}`}>
        <button type="submit" className={ui.btnPrimary} disabled={!valid || sending}>
          {sending ? 'Đang gửi…' : 'Xác nhận'}
        </button>
        <button type="button" className={ui.btnSecondary} disabled={sending} onClick={() => setOpen(false)}>
          Đóng
        </button>
      </div>
    );
  }

  function renderPinMessage() {
    return (
      result && (
        <p
          className={
            result.ok
              ? 'm-0 text-[13px] text-[#067647] dark:text-[#47cd89]'
              : 'm-0 text-[13px] text-[#b42318] dark:text-[#f97066]'
          }
          role={result.ok ? 'status' : 'alert'}
        >
          {result.text}
        </p>
      )
    );
  }

  return (
    <form
      className={`flex w-full max-w-[340px] flex-col gap-3 ${center ? 'mx-auto items-center text-center' : 'items-start text-left'}`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <PinOtp
        value={pin}
        onChange={(next) => {
          const completed = next.length === PIN_LENGTH && pin.length < PIN_LENGTH;
          setPin(next);
          if (completed) void submit(next);
        }}
        disabled={sending}
      />
      {renderPinActions()}
      <small className="text-[12px] leading-snug text-[#667085] dark:text-(--muted)">
        Mã PIN chỉ gửi tới trang Messenger, Lumina không lưu.
      </small>
      {renderPinMessage()}
    </form>
  );
}

// One real hidden input over 6 visual slots (same technique as input-otp): typing, backspace, paste and screen readers work natively.
function PinOtp({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, PIN_LENGTH - 1);
  const slot = (index: number) => (
    <div
      key={index}
      className={`relative flex size-10 items-center justify-center rounded-[6px] border bg-transparent text-lg text-[#344054] transition-shadow dark:text-(--ink) ${
        focused && index === active
          ? 'border-(--blue) ring-2 ring-(--blue)/40'
          : 'border-[#d0d5dd] dark:border-[#3a3f4b]'
      }`}
    >
      {value[index] ? (
        <span aria-hidden="true">•</span>
      ) : (
        focused && index === value.length && <span aria-hidden="true" className="h-5 w-px animate-pulse bg-current" />
      )}
    </div>
  );
  return (
    <div className={`relative inline-flex items-center gap-2 ${disabled ? 'opacity-60' : ''}`}>
      {[0, 1, 2].map(slot)}
      <span aria-hidden="true" className="h-px w-2 bg-[#98a2b3] dark:bg-[#3a3f4b]" />
      {[3, 4, 5].map(slot)}
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        maxLength={PIN_LENGTH}
        value={value}
        disabled={disabled}
        aria-label="Mã PIN khôi phục tin nhắn mã hóa"
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPaste={(event) => {
          event.preventDefault();
          onChange(event.clipboardData.getData('text').replace(/\D/g, '').slice(0, PIN_LENGTH));
        }}
        className="absolute inset-0 size-full cursor-text opacity-0 disabled:cursor-not-allowed"
      />
    </div>
  );
}
