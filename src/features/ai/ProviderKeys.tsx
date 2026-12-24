import {
  clearKey,
  loginProvider,
  refreshProviders,
  saveKey,
  SECRET_NAMES,
  secretSource,
  sessionKey,
  useAi,
} from '@/features/ai/aiCli';
import { AccountManager, AccountRow } from '@/features/settings/AccountManager';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';

export const secondaryButton =
  'min-h-10 cursor-pointer rounded-[5px] border border-[#dfe3dc] bg-white px-[18px] text-base leading-tight font-[650] text-[#556057] dark:hover:enabled:bg-(--raised) dark:hover:enabled:text-(--blue) disabled:cursor-not-allowed disabled:border-[#e2e5e0] disabled:bg-[#f0f1ee] disabled:text-[#9da49b] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)';

export const AI = {
  anthropic: { name: 'Claude', icon: 'claude.svg', login: 'claude' },
  openai: { name: 'ChatGPT', icon: 'openai.svg', login: 'codex' },
  google: { name: 'Gemini', icon: 'googlegemini.svg', login: null },
} as const;
export type AIProvider = keyof typeof AI;
export const aiIds = Object.keys(AI) as AIProvider[];

export function ProviderKeys({ provider }: { provider?: AIProvider }) {
  const [picked, setPicked] = useState(provider);
  return picked ? (
    <>
      {!provider && (
        <button
          className="cursor-pointer self-start border-0 bg-transparent px-1.5 py-1 text-[15px] text-[#5d6575] dark:text-(--muted) [[data-settings-page]_&]:dark:text-(--ink)"
          type="button"
          onClick={() => setPicked(undefined)}
        >
          ← Công cụ AI
        </button>
      )}
      <ProviderAccounts key={picked} id={picked} />
    </>
  ) : (
    <div className="grid grid-cols-3 gap-4 max-[1050px]:grid-cols-2 max-[600px]:grid-cols-1">
      {aiIds.map((id) => (
        <button
          type="button"
          className="flex min-h-[76px] cursor-pointer items-center gap-3 rounded-[13px] border border-[#dfe6ef] bg-white p-4 text-left text-[17px] text-[#16243a] hover:border-[#9fbfff] hover:bg-[#f6f9ff] hover:text-[#175cd3] focus-visible:border-[#9fbfff] focus-visible:bg-[#f6f9ff] focus-visible:text-[#175cd3] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue) dark:focus-visible:bg-(--surface) [&_img]:size-[30px] [&_img]:object-contain [.settings-page_&_img[src$='openai.svg']]:dark:invert"
          key={id}
          onClick={() => setPicked(id)}
        >
          <img src={'/brand-icons/' + AI[id].icon} alt="" />
          {AI[id].name}
        </button>
      ))}
    </div>
  );
}

function ProviderAccounts({ id }: { id: AIProvider }) {
  const ai = useAi();
  const { name, login, icon } = AI[id];
  const cli = ai.providers.find((item) => item.id === login);
  const source = secretSource(ai.secretSources, id);
  const keyName = SECRET_NAMES[id]!;
  const keys = ai.keyIds[keyName] ?? [];
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function update(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(typeof error === 'string' ? error : 'Không cập nhật được token.');
    } finally {
      setBusy(false);
    }
  }
  function manage(key: string, remove: boolean) {
    if (remove && !window.confirm('Xóa token đã chọn khỏi máy này?')) return;
    void update(async () => {
      await invoke('secret_manage', { name: keyName, id: key, remove });
      await refreshProviders();
    });
  }
  const locked = busy || ai.checking;
  return (
    <AccountManager
      icon={icon}
      service={id}
      title={name}
      addLabel="Đăng nhập web"
      add={
        <button
          className={secondaryButton}
          type="button"
          disabled={locked || (!isTauri() && id !== 'google')}
          onClick={() => {
            setEditing(!editing);
            setValue('');
            setError('');
          }}
        >
          {editing ? 'Hủy nhập' : 'Thêm token'}
        </button>
      }
      prefix={
        <>
          {editing && (
            <form
              className="mb-3.5 flex flex-wrap items-end gap-3 rounded-xl bg-[#f6f9ff] p-4 dark:bg-(--raised) [&_input]:min-h-[38px] [&_input]:min-w-0 [&_input]:rounded-lg [&_input]:border [&_input]:border-[#cbd5e4] [&_input]:bg-white [&_input]:p-[9px] dark:[&_input]:border-(--line) dark:[&_input]:bg-(--raised) dark:[&_input]:text-(--ink)"
              onSubmit={(event) => {
                event.preventDefault();
                void update(async () => {
                  const problem = await saveKey(id, value);
                  if (problem) throw problem;
                  setValue('');
                  setEditing(false);
                });
              }}
            >
              <label className="grid flex-[1_1_200px] gap-[7px] text-sm">
                API token · {name}
                <input
                  autoFocus
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={400}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                />
              </label>
              <button
                type="submit"
                className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-(--blue) bg-(--blue) px-3.5 py-[9px] text-base leading-tight font-[650] text-white hover:bg-(--blue-dark) disabled:cursor-not-allowed dark:bg-(--blue-dark)"
                disabled={locked || !value.trim()}
              >
                Lưu token
              </button>
            </form>
          )}
          {login && cli?.installed && (
            <AccountRow
              icon={icon}
              name={cli.account?.email || (login === 'claude' ? 'Claude Code' : 'Codex')}
              detail={
                cli.loggedIn
                  ? [
                      login === 'claude' ? 'Claude Code' : 'Codex',
                      cli.account?.plan?.replace(/^./, (character) => character.toUpperCase()),
                      'Đã đăng nhập',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Chưa đăng nhập'
              }
              extra={
                cli.loggedIn && (
                  <small className="text-sm text-(--muted) [[data-settings-page]_&]:dark:text-(--ink)">
                    {ai.requests[sessionKey(login)] ?? 0} yêu cầu trong phiên ứng dụng này
                  </small>
                )
              }
            >
              {cli.loggedIn && (
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={busy}
                  onClick={() =>
                    void update(() => invoke<void>('open_personal_service', { service: login + '_usage' }))
                  }
                >
                  Xem hạn mức ↗
                </button>
              )}
              {!cli.loggedIn && (
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={!!ai.loggingIn}
                  onClick={() => void loginProvider(login)}
                >
                  {ai.loggingIn === login ? 'Đang chờ…' : 'Đăng nhập'}
                </button>
              )}
            </AccountRow>
          )}
          {source === 'env' && <AccountRow icon={icon} name="Token môi trường" detail="Ưu tiên theo cấu hình máy" />}
          {source === 'session' && (
            <AccountRow icon={icon} name="Token trình duyệt" detail="Chỉ dùng trong tab này">
              <button type="button" className={secondaryButton} onClick={() => void clearKey(id)}>
                Xóa
              </button>
            </AccountRow>
          )}
          {keys.map((key, index) => (
            <AccountRow
              icon={icon}
              key={key}
              name={'Token · ' + key.slice(-6)}
              detail={index === 0 && source !== 'env' ? 'Ưu tiên' : 'Đã lưu trên máy'}
            >
              {index > 0 && source !== 'env' && (
                <button type="button" className={secondaryButton} disabled={locked} onClick={() => manage(key, false)}>
                  Ưu tiên
                </button>
              )}
              <button type="button" className={secondaryButton} disabled={locked} onClick={() => manage(key, true)}>
                Xóa
              </button>
            </AccountRow>
          ))}
          {(error || ai.error) && (
            <p className="my-3 text-sm text-[#b42318]" role="alert">
              {error || ai.error}
            </p>
          )}
        </>
      }
    />
  );
}
