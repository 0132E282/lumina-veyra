import { confirmDialog } from '@/shared/confirm';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { RowSettings } from '@/components/RowSettings';
import { ui } from '@/components/ui';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { authTelegram, connectTelegram, forgetTelegram, initTelegram, useTelegram } from './Telegram';

const field = 'grid min-w-0 gap-1.5 text-sm font-medium text-[#344054] focus-within:outline-none dark:text-(--ink)';
const input = ui.input + ' h-10 w-full min-w-0 bg-white dark:bg-(--raised)';
const actionFocus = ' focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)';
const note = 'm-0 text-[13px] leading-[1.5] text-[#667085] dark:text-(--muted)';

/** The inbox uses the add form in a dialog; Settings also shows existing accounts. */
export function TelegramConnect({ mode = 'manage', onCancel }: { mode?: 'manage' | 'add'; onCancel?: () => void }) {
  const { slots, prompt, error, busy } = useTelegram();
  const [kind, setKind] = useState<'personal' | 'bot'>('personal');
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [token, setToken] = useState('');
  const [answer, setAnswer] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    void initTelegram();
  }, []);
  useEffect(() => {
    if (mode !== 'manage') return;
    const target = dialog.current;
    if (!target) return;
    if (addOpen && !target.open) target.showModal();
    else if (!addOpen && target.open) target.close();
  }, [addOpen, mode]);
  async function connect() {
    try {
      await connectTelegram(kind, { apiId: Number(apiId), apiHash, phone, token });
      setApiHash('');
      setToken('');
    } catch {
      /* The shared store displays the error. */
    }
  }
  async function fetchApi() {
    setFetching(true);
    setFetchError('');
    try {
      const api = await invoke<{ apiId: string; apiHash: string } | null>('telegram_fetch_api');
      if (api) {
        setApiId(api.apiId);
        setApiHash(api.apiHash);
      }
    } catch (reason: unknown) {
      setFetchError(typeof reason === 'string' ? reason : 'Không lấy được API Telegram.');
    } finally {
      setFetching(false);
    }
  }
  function submitAnswer() {
    if (!prompt || !answer) return;
    const value = answer;
    setAnswer('');
    void authTelegram(prompt.slot, prompt.kind, value).catch(() => {});
  }
  function renderEmptyAccounts() {
    return (
      !slots.length && (
        <div className={ui.connectEmpty}>
          <h2>Chưa có tài khoản Telegram</h2>
          <p>
            {isTauri()
              ? 'Thêm tài khoản cá nhân hoặc bot để bắt đầu.'
              : 'Mở ứng dụng desktop để quản lý tài khoản Telegram.'}
          </p>
        </div>
      )
    );
  }

  if (mode === 'manage') {
    return (
      <div className="grid min-w-0 gap-4">
        <div className={ui.connectToolbar}>
          <strong>Tài khoản Telegram</strong>
          <button type="button" className={ui.btnPrimary} disabled={!isTauri()} onClick={() => setAddOpen(true)}>
            Thêm tài khoản
          </button>
        </div>
        {slots.map((slot) => (
          <article key={slot.slot} className={ui.accountCard + ' flex-wrap'}>
            <span className={ui.accountAvatar} aria-hidden="true">
              {slot.name.slice(0, 1)}
            </span>
            <div className={ui.accountInfo}>
              <strong>{slot.name}</strong>
              <span>
                <i className={slot.connected ? ui.dotOn : ui.dotOff} aria-hidden="true" />
                {slot.kind === 'bot' ? 'Bot' : 'Cá nhân'} ·{' '}
                {slot.connected ? 'Đã kết nối' : busy === slot.slot ? 'Đang kết nối…' : 'Đã lưu trên máy'}
              </span>
            </div>
            <div className={ui.accountActions}>
              {slot.connected ? (
                <LogoutButton disabled={!!busy} logout={() => forgetTelegram(slot.slot).then(() => {})} />
              ) : (
                <>
                  <RowSettings name={slot.name}>
                    <button
                      type="button"
                      className={ui.btnSecondary}
                      disabled={!!busy}
                      onClick={async () => {
                        if (await confirmDialog('Gỡ tài khoản Telegram và xóa phiên đã lưu?'))
                          void forgetTelegram(slot.slot).catch(() => {});
                      }}
                    >
                      Gỡ
                    </button>
                  </RowSettings>
                  <button
                    type="button"
                    className={ui.btnSecondary}
                    disabled={!!busy}
                    onClick={() => {
                      setAddOpen(true);
                      void connectTelegram(slot.kind, {}, slot.slot).catch(() => {});
                    }}
                  >
                    Đăng nhập lại
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
        {renderEmptyAccounts()}
        {error && !addOpen && (
          <p role="alert" className={ui.settingsError}>
            {error}
          </p>
        )}
        <dialog
          ref={dialog}
          className={ui.dialog + ' w-[min(480px,calc(100%-32px))]! max-h-[calc(100dvh-32px)] overflow-y-auto'}
          aria-labelledby="telegram-account-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            setAddOpen(false);
          }}
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 id="telegram-account-dialog-title" className="mb-0!">
              Thêm tài khoản Telegram
            </h2>
            <button
              type="button"
              className={ui.closeX + actionFocus}
              aria-label="Đóng"
              onClick={() => setAddOpen(false)}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          {addOpen && <TelegramConnect mode="add" onCancel={() => setAddOpen(false)} />}
        </dialog>
      </div>
    );
  }
  function renderAccountLogin() {
    return (
      <form
        className="grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <p className={note}>Hỗ trợ tin nhắn văn bản. Cần Node.js 20 trở lên trên PATH của ứng dụng.</p>
        <label className={field}>
          Loại tài khoản
          <Select
            value={kind}
            disabled={!!busy}
            onChange={(event) => setKind(event.target.value as 'personal' | 'bot')}
          >
            <option value="personal">Telegram cá nhân</option>
            <option value="bot">Telegram bot</option>
          </Select>
        </label>
        {kind === 'personal' ? (
          <>
            <div className="grid gap-1.5">
              <button
                type="button"
                className={ui.btnSecondary + actionFocus}
                disabled={!isTauri() || !!busy || fetching}
                onClick={() => void fetchApi()}
              >
                {fetching ? 'Đang chờ bạn đăng nhập…' : 'Đăng nhập my.telegram.org để lấy API'}
              </button>
              {fetchError && (
                <p role="alert" className={ui.settingsError}>
                  {fetchError}
                </p>
              )}
            </div>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <label className={field}>
                API ID
                <input
                  className={input}
                  inputMode="numeric"
                  autoComplete="off"
                  value={apiId}
                  onChange={(event) => setApiId(event.target.value)}
                />
              </label>
              <label className={field}>
                API hash
                <input
                  className={input}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiHash}
                  onChange={(event) => setApiHash(event.target.value)}
                />
              </label>
            </div>
            <label className={field}>
              Số điện thoại quốc tế
              <input
                className={input}
                type="tel"
                autoComplete="tel"
                placeholder="+84…"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <p className={note}>
              API ID và API hash được tự điền sau khi đăng nhập. Nếu tài khoản chưa có ứng dụng, hãy tạo một ứng dụng
              trên trang đó. Telegram có thể yêu cầu mã đăng nhập và mật khẩu hai bước. Mỗi hội thoại tải 100 tin gần
              nhất.
            </p>
          </>
        ) : (
          <>
            <label className={field}>
              Bot token
              <input
                className={input}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(event) => setToken(event.target.value)}
              />
            </label>
            <p className={note}>
              Bot chỉ hiện tin nhận trong phiên; tin cũ có thể không có. Bot dùng webhook không thể nhận tin theo cách
              này. Không dùng cùng bot với trình nhận cập nhật khác vì cập nhật có thể được xác nhận tại đây.
            </p>
          </>
        )}
        {!prompt && (
          <div className={ui.dialogActions + ' flex-wrap'}>
            {onCancel && (
              <button type="button" className={ui.btnSecondary + actionFocus} onClick={onCancel}>
                Đóng
              </button>
            )}
            <button type="submit" className={ui.btnPrimary + actionFocus} disabled={!isTauri() || !!busy}>
              Kết nối
            </button>
          </div>
        )}
      </form>
    );
  }

  function renderVerificationForm() {
    return (
      prompt && (
        <form
          className="grid min-w-0 gap-3 rounded-lg border border-(--line) bg-[#f9fafb] p-4 dark:bg-(--raised)"
          onSubmit={(event) => {
            event.preventDefault();
            submitAnswer();
          }}
        >
          <label className={field}>
            {prompt.kind === 'code' ? 'Mã xác nhận Telegram' : 'Mật khẩu hai bước'}
            <input
              className={input}
              type="password"
              autoComplete="off"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
            />
          </label>
          <div className={ui.dialogActions + ' flex-wrap'}>
            {onCancel && (
              <button type="button" className={ui.btnSecondary + actionFocus} onClick={onCancel}>
                Đóng
              </button>
            )}
            <button type="submit" className={ui.btnPrimary + actionFocus} disabled={!answer}>
              Xác nhận
            </button>
          </div>
        </form>
      )
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      {renderAccountLogin()}
      {renderVerificationForm()}
      {busy && (
        <p role="status" className={note}>
          Đang kết nối… Đóng cửa sổ sẽ không dừng yêu cầu.
        </p>
      )}
      {error && (
        <p role="alert" className={ui.settingsError}>
          {error}
        </p>
      )}
    </div>
  );
}
