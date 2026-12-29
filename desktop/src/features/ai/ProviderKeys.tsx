import { confirmDialog } from '@/shared/confirm';
import { clearKey, manageKey, saveKey, SECRET_NAMES, secretSource, useAi } from '@/features/ai/aiCli';
import { CliAccounts } from '@/features/ai/CliAccounts';
import { AccountManager, AccountRow, actions, toolbar } from '@/features/settings/AccountManager';
import { isTauri } from '@tauri-apps/api/core';
import { ui } from '@/components/ui';
import { useEffect, useRef, useState } from 'react';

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
  const [picked, setPicked] = useState<AIProvider | null>(provider ?? null);
  return picked ? (
    <>
      {!provider && (
        <button
          className="cursor-pointer self-start border-0 bg-transparent px-1.5 py-1 text-[15px] text-[#5d6575] dark:text-(--muted) [[data-settings-page]_&]:dark:text-(--ink)"
          type="button"
          onClick={() => setPicked(null)}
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
  async function manage(key: string, remove: boolean) {
    if (remove && !(await confirmDialog('Xóa token đã chọn khỏi máy này?'))) return;
    void update(async () => {
      await manageKey(id, key, remove);
    });
  }
  const locked = busy || ai.checking;
  const cliLabels = { claude: 'Claude Code', codex: 'Codex' };
  const addToken = (
    <button
      className={secondaryButton}
      type="button"
      disabled={locked || (!isTauri() && id !== 'google')}
      onClick={() => {
        setEditing(true);
        setValue('');
        setError('');
      }}
    >
      Thêm token
    </button>
  );
  const content = (
    <>
      {editing && (
        <TokenDialog
          name={name}
          value={value}
          locked={locked}
          error={error}
          onChange={setValue}
          onClose={() => setEditing(false)}
          onSave={() =>
            void update(async () => {
              const problem = await saveKey(id, value);
              if (problem) throw problem;
              setValue('');
              setEditing(false);
            })
          }
        />
      )}
      {login && cli?.installed && <CliAccounts provider={login} label={cliLabels[login]} icon={icon} />}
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
  );
  // Claude và Codex đăng nhập bằng CLI nên app tự nhận trạng thái; chỉ Gemini cần hồ sơ web.
  if (login)
    return (
      <div>
        <div className={toolbar}>
          <strong>Tài khoản {name}</strong>
          <div className={actions}>{addToken}</div>
        </div>
        {cli && !cli.installed && <p className="text-sm text-(--muted)">Máy này chưa cài {cliLabels[login]}.</p>}
        {content}
      </div>
    );
  return (
    <AccountManager icon={icon} service={id} title={name} addLabel="Đăng nhập web" add={addToken} prefix={content} />
  );
}

/** Cửa sổ nhập API token; lỗi lưu hiện ngay trong cửa sổ. */
function TokenDialog({
  name,
  value,
  locked,
  error,
  onChange,
  onClose,
  onSave,
}: {
  name: string;
  value: string;
  locked: boolean;
  error: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={ui.dialog + ' w-[min(460px,calc(100vw-32px))]!'}
      aria-label={'Thêm token ' + name}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        className={ui.dialogForm}
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <label className="grid gap-[7px] text-sm">
          API token · {name}
          <input
            autoFocus
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={400}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="m-0 text-sm text-[#b42318]">
            {error}
          </p>
        )}
        <div className={ui.dialogActions}>
          <button type="button" className={ui.btnSecondary} onClick={onClose}>
            Đóng
          </button>
          <button type="submit" className={ui.btnPrimary} disabled={locked || !value.trim()}>
            Lưu token
          </button>
        </div>
      </form>
    </dialog>
  );
}
