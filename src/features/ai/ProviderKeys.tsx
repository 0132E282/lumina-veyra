import '@/features/settings/settings-hover.css';
import { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { AccountManager, AccountRow } from '@/features/settings/AccountManager';
import { clearKey, loginProvider, refreshProviders, saveKey, SECRET_NAMES, secretSource, sessionKey, useAi } from '@/features/ai/aiCli';

export const AI = {
  anthropic: { name: 'Claude', icon: 'claude.svg', login: 'claude' },
  openai: { name: 'ChatGPT', icon: 'openai.svg', login: 'codex' },
  google: { name: 'Gemini', icon: 'googlegemini.svg', login: null },
} as const;
export type AIProvider = keyof typeof AI;
export const aiIds = Object.keys(AI) as AIProvider[];

export function ProviderKeys({ provider }: { provider?: AIProvider }) {
  const [picked, setPicked] = useState(provider);
  return picked ? <>
    {!provider && <button className="settings-back" type="button" onClick={() => setPicked(undefined)}>← Công cụ AI</button>}
    <ProviderAccounts key={picked} id={picked} />
  </> : <div className="settings-card-grid">{aiIds.map(id =>
    <button type="button" className="service-tile" key={id} onClick={() => setPicked(id)}><img src={'/brand-icons/' + AI[id].icon} alt="" />{AI[id].name}</button>)}</div>;
}

function ProviderAccounts({ id }: { id: AIProvider }) {
  const ai = useAi();
  const { name, login, icon } = AI[id];
  const cli = ai.providers.find(item => item.id === login);
  const source = secretSource(ai.secretSources, id);
  const keyName = SECRET_NAMES[id]!;
  const keys = ai.keyIds[keyName] ?? [];
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function update(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(typeof e === 'string' ? e : 'Không cập nhật được token.'); }
    finally { setBusy(false); }
  }
  function manage(key: string, remove: boolean) {
    if (remove && !window.confirm('Xóa token đã chọn khỏi máy này?')) return;
    void update(async () => {
      await invoke('secret_manage', { name: keyName, id: key, remove });
      await refreshProviders();
    });
  }
  const locked = busy || ai.checking;
  return <AccountManager icon={icon} service={id} title={name} addLabel="Đăng nhập web"
    add={<button className="chat-secondary-button" type="button" disabled={locked || (!isTauri() && id !== 'google')} onClick={() => { setEditing(!editing); setValue(''); setError(''); }}>{editing ? 'Hủy nhập' : 'Thêm token'}</button>}
    prefix={<>
      {editing && <form className="account-create" onSubmit={e => {
        e.preventDefault();
        void update(async () => {
          const problem = await saveKey(id, value);
          if (problem) throw problem;
          setValue(''); setEditing(false);
        });
      }}>
        <label>API token · {name}<input autoFocus type="password" autoComplete="off" spellCheck={false} maxLength={400} value={value} onChange={e => setValue(e.target.value)} /></label>
        <button type="submit" className="button button-primary" disabled={locked || !value.trim()}>Lưu token</button>
      </form>}
      {login && cli?.installed && <AccountRow icon={icon}
        name={cli.account?.email || (login === 'claude' ? 'Claude Code' : 'Codex')}
        detail={cli.loggedIn ? [login === 'claude' ? 'Claude Code' : 'Codex', cli.account?.plan?.replace(/^./, c => c.toUpperCase()), 'Đã đăng nhập'].filter(Boolean).join(' · ') : 'Chưa đăng nhập'}
        extra={cli.loggedIn && <small className="ai-usage">{ai.requests[sessionKey(login)] ?? 0} yêu cầu trong phiên ứng dụng này</small>}>
        {cli.loggedIn && <button type="button" className="chat-secondary-button" disabled={busy} onClick={() => void update(() => invoke<void>('open_personal_service', { service: login + '_usage' }))}>Xem hạn mức ↗</button>}
        {!cli.loggedIn && <button type="button" className="chat-secondary-button" disabled={!!ai.loggingIn} onClick={() => void loginProvider(login)}>{ai.loggingIn === login ? 'Đang chờ…' : 'Đăng nhập'}</button>}
      </AccountRow>}
      {source === 'env' && <AccountRow icon={icon} name="Token môi trường" detail="Ưu tiên theo cấu hình máy" />}
      {source === 'session' && <AccountRow icon={icon} name="Token trình duyệt" detail="Chỉ dùng trong tab này"><button type="button" className="chat-secondary-button" onClick={() => void clearKey(id)}>Xóa</button></AccountRow>}
      {keys.map((key, i) => <AccountRow icon={icon} key={key} name={'Token · ' + key.slice(-6)} detail={i === 0 && source !== 'env' ? 'Ưu tiên' : 'Đã lưu trên máy'}>
        {i > 0 && source !== 'env' && <button type="button" className="chat-secondary-button" disabled={locked} onClick={() => manage(key, false)}>Ưu tiên</button>}
        <button type="button" className="chat-secondary-button" disabled={locked} onClick={() => manage(key, true)}>Xóa</button>
      </AccountRow>)}
      {(error || ai.error) && <p className="zalo-settings-error" role="alert">{error || ai.error}</p>}
    </>} />;
}
