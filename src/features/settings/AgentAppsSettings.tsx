import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { AGENT_APP_GROUPS, AGENT_APP_TEMPLATES, OAUTH_ONLY_APPS, agentApps, commandLine, hasControlChars, parseArgs, useAgentApps, type AgentApp, type AgentAppKind, type AgentAppTemplate } from '@/features/ai/agentApps';
import { MCP_PROVIDERS, refreshProviders, useAi } from '@/features/ai/aiCli';
import { AgentGlyph } from './AgentAppIcons';

/** Gợi ý tên header phổ biến; chỉ điền tên, giá trị do người dùng nhập. */
const HEADER_PRESETS = [
  { name: 'Authorization', label: 'Authorization: Bearer …', hint: 'Dán giá trị dạng Bearer <token>' },
  { name: 'X-API-Key', label: 'X-API-Key', hint: 'Khóa API đặt trong header X-API-Key' },
];
const ago = (at: number) => { const s = Math.max(0, Math.round(Date.now() / 1000 - (at > 1e12 ? at / 1000 : at))); return s < 60 ? 'vừa xong' : s < 3600 ? `${Math.floor(s / 60)} phút trước` : s < 86400 ? `${Math.floor(s / 3600)} giờ trước` : `${Math.floor(s / 86400)} ngày trước`; };

const KIND_LABEL: Record<AgentAppKind, string> = { http: 'Máy chủ từ xa (HTTP)', sse: 'Máy chủ từ xa (SSE, kiểu cũ)', stdio: 'Lệnh chạy trên máy (stdio)' };
const CUSTOM_COLOR = '#53647c';
type Row = { name: string; value: string; kept: boolean };

function statusOf(app: AgentApp): { label: string; tone: 'on' | 'off' | 'error'; title: string } {
  const failed = app.lastCheck && !app.lastCheck.ok;
  const target = app.kind === 'stdio' ? commandLine(app.command ?? '', app.args) : app.url ?? '';
  const base = `${KIND_LABEL[app.kind]}\n${target}`;
  if (failed) return { label: 'Lỗi', tone: 'error', title: `${base}\nLỗi: ${app.lastCheck?.message ?? ''}` };
  return { label: app.enabled ? 'Bật' : 'Tắt', tone: app.enabled ? 'on' : 'off', title: base };
}

/** Menu "…" của mục đã thêm: sửa, kiểm tra, xóa. */
function ItemMenu({ app, disabled, onEdit, onTest, onRemove }: { app: AgentApp; disabled: boolean; onEdit: () => void; onTest: () => void; onRemove: () => void }) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const open = pos !== null;
  const box = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setPos(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !list.current?.contains(t)) setPos(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPos(null); trigger.current?.focus(); } };
    const move = () => setPos(null);
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key, true);
    window.addEventListener('resize', move); window.addEventListener('scroll', move, true);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', move); window.removeEventListener('scroll', move, true); };
  }, [open]);
  useEffect(() => { list.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  function toggle() {
    if (open) { close(); return; }
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const height = 124;
    const top = r.bottom + 4 + height > window.innerHeight ? Math.max(8, r.top - 4 - height) : r.bottom + 4;
    setPos({ top, right: Math.max(8, window.innerWidth - r.right) });
  }
  const pick = (fn: () => void) => () => { close(); fn(); };
  return <span className="agent-app-menu" ref={box}>
    <button type="button" ref={trigger} className="agent-app-more" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-label={`Tùy chọn ${app.name}`} onClick={toggle}><Icon name="more" size={18} /></button>
    {pos && createPortal(<span className="agent-app-menu-list agent-app-menu-floating" role="menu" ref={list} style={{ top: pos.top, right: pos.right }}>
      <button type="button" role="menuitem" onClick={pick(onEdit)}>Sửa</button>
      <button type="button" role="menuitem" onClick={pick(onTest)}>Kiểm tra</button>
      <button type="button" role="menuitem" className="danger" onClick={pick(onRemove)}>Xóa</button>
    </span>, document.body)}
  </span>;
}

/** Vỏ hộp thoại modal: Esc/click nền/nút đóng, aria-modal, trả focus về phần tử đã mở hộp. */
function DialogShell({ className, titleId, onClose, children }: { className: string; titleId: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  return <dialog ref={dialog} className={`key-dialog agent-app-dialog ${className}`} aria-modal="true" aria-labelledby={titleId}
    onCancel={e => { e.preventDefault(); onClose(); }} onClose={onClose} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="agent-dialog-body">{children}</div>
  </dialog>;
}

/** Hộp sửa một ứng dụng đã thêm. */
function AppDialog({ app, template, onClose }: { app: AgentApp; template: AgentAppTemplate | null; onClose: () => void }) {
  const titleId = useId();
  return <DialogShell className="agent-edit-dialog" titleId={titleId} onClose={onClose}>
    <AppForm app={app} template={template} titleId={titleId} onClose={onClose} />
  </DialogShell>;
}

/** Danh mục chọn ứng dụng và form nhập token/cấu hình trong cùng một popup. */
function AddAppDialog({ apps, desktop, onClose }: { apps: AgentApp[]; desktop: boolean; onClose: () => void }) {
  const titleId = useId();
  const [step, setStep] = useState<{ template: AgentAppTemplate | null } | null>(null);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const match = (...texts: string[]) => !needle || texts.some(t => t.toLowerCase().includes(needle));
  const taken = new Set(apps.map(a => a.name.toLowerCase()));
  const showCustomCard = match('Tùy chỉnh', 'MCP server của bạn', 'máy chủ');
  const showGoogleCard = match('Google', 'Đăng nhập');
  const sections = AGENT_APP_GROUPS.map(g => ({
    g, items: AGENT_APP_TEMPLATES.filter(t => t.group === g.id && !taken.has(t.name.toLowerCase()) && match(t.name, t.description)),
    locked: OAUTH_ONLY_APPS.filter(t => t.group === g.id && match(t.name, t.description)),
  })).filter(s => s.items.length || s.locked.length);
  const nothing = !sections.length && !showCustomCard && !showGoogleCard;
  return <DialogShell className="agent-add-dialog" titleId={titleId} onClose={onClose}>
    {step ? <AppForm key={step.template?.id ?? 'custom'} app={null} template={step.template} titleId={titleId} onClose={onClose} onBack={() => setStep(null)} /> : <>
      <header className="agent-dialog-head agent-add-head">
        <h2 id={titleId}>Thêm ứng dụng</h2>
        <button type="button" className="agent-app-icon-button" aria-label="Đóng" title="Đóng" onClick={onClose}><Icon name="close" size={18} /></button>
      </header>
      <input type="search" className="agent-apps-search agent-add-search" aria-label="Tìm ứng dụng cho Agent" placeholder="Tìm ứng dụng" value={query} onChange={e => setQuery(e.target.value)} />
      <div className="agent-add-scroll">
        {sections.map(({ g, items, locked }) => <div key={g.id} className="agent-app-group"><h3>{g.label}</h3>
          <div className="settings-card-grid">
            {items.map(t => <AppCard key={t.id} name={t.name} description={t.description} color={t.color} logo={t.logo} busy={false} desktop={desktop} onAdd={() => setStep({ template: t })} />)}
            {locked.map(t => <AppCard key={t.id} name={t.name} description={t.description} color={t.color} logo={t.logo} locked busy={false} desktop={desktop} />)}
          </div></div>)}
        {(showCustomCard || showGoogleCard) && <div className="agent-app-group"><h3>Tùy chỉnh</h3>
          <div className="settings-card-grid">
            {showCustomCard && <AppCard name="Tùy chỉnh (MCP server của bạn)" description="Tự nhập địa chỉ máy chủ MCP hoặc lệnh chạy trên máy." color={CUSTOM_COLOR} plug busy={false} desktop={desktop} onAdd={() => setStep({ template: null })} />}
            {showGoogleCard && <AppCard name="Đăng nhập Google" description="Lấy token Google làm header Authorization cho máy chủ MCP Google của bạn." color="#4285f4" google note="Đăng nhập Google · sắp có" locked busy={false} desktop={desktop} />}
          </div></div>}
        {nothing && <p className="agent-app-note">Không có ứng dụng phù hợp.</p>}
      </div>
    </>}
  </DialogShell>;
}

/** Form nhập token/URL/lệnh cho một ứng dụng (mẫu, tùy chỉnh hoặc sửa). */
function AppForm({ app, template, titleId, onClose, onBack }: { app: AgentApp | null; template: AgentAppTemplate | null; titleId: string; onClose: () => void; onBack?: () => void }) {
  const [name, setName] = useState(app?.name ?? template?.name ?? '');
  const [kind, setKind] = useState<AgentAppKind>(app?.kind ?? template?.kind ?? 'http');
  const [url, setUrl] = useState(app?.url ?? template?.url ?? '');
  const [command, setCommand] = useState(app?.command ?? template?.command ?? '');
  const [args, setArgs] = useState((app?.args ?? template?.args ?? []).join('\n'));
  const [rows, setRows] = useState<Row[]>(app ? app.secretNames.map(n => ({ name: n, value: '', kept: true })) : template ? [{ name: template.secretName, value: '', kept: false }] : []);
  const [shown, setShown] = useState<Set<number>>(new Set());
  const toggled = (set: Set<number>, i: number) => { const next = new Set(set); if (!next.delete(i)) next.add(i); return next; };
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stdio = kind === 'stdio';
  const argList = parseArgs(args);
  const preview = stdio && command.trim() ? commandLine(command.trim(), argList) : '';
  function problem(): string {
    if (!name.trim()) return 'Nhập tên ứng dụng.';
    const fields = [name, url, command, ...argList, ...rows.flatMap(r => [r.name, r.value])];
    if (fields.some(hasControlChars) || args.split('\n').some(hasControlChars)) return 'Không dùng ký tự điều khiển trong các ô nhập.';
    if (stdio && !command.trim()) return 'Nhập lệnh cần chạy.';
    if (!stdio && !url.trim()) return 'Nhập địa chỉ máy chủ (https://…).';
    if (rows.some(r => !r.name.trim())) return 'Mỗi mục bí mật cần có tên.';
    return '';
  }
  async function submit() {
    const issue = problem();
    if (issue) { setError(issue); return; }
    setBusy(true); setError('');
    try {
      await agentApps.save({
        id: app?.id, name: name.trim(), kind, url: stdio ? undefined : url.trim(), command: stdio ? command.trim() : undefined,
        args: stdio ? argList : undefined, secrets: rows.map(r => ({ name: r.name.trim(), value: r.value })), confirmed,
      });
      onClose();
    } catch (e) { setError(typeof e === 'string' ? e : 'Không lưu được ứng dụng.'); }
    finally { setBusy(false); }
  }
  const secretLabel = stdio ? 'Biến môi trường' : 'Header xác thực';
  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((x, j) => j === i ? { ...x, ...patch } : x));
  function addPreset(preset: string) {
    if (rows.some(r => r.name.trim().toLowerCase() === preset.toLowerCase())) return;
    const empty = rows.findIndex(r => !r.name.trim() && !r.kept);
    if (empty >= 0) setRow(empty, { name: preset });
    else if (rows.length < 20) setRows([...rows, { name: preset, value: '', kept: false }]);
  }
  return <>
    <header className="agent-dialog-head">
      {onBack && <button type="button" className="agent-app-icon-button" aria-label="Quay lại danh mục" title="Quay lại danh mục" onClick={onBack}><span className="agent-back-glyph"><Icon name="chevron" size={18} /></span></button>}
      <AppIcon name={name || 'MCP'} color={template?.color ?? CUSTOM_COLOR} logo={template?.logo} plug={!template} />
      <h2 id={titleId}>{app ? `Sửa ${app.name}` : template ? `Thêm ${template.name}` : 'Thêm máy chủ MCP của bạn'}</h2>
    </header>
    <form className="key-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {template && !app && <p className="agent-app-note">Tạo token tại <a href={template.guideUrl} target="_blank" rel="noopener noreferrer">{template.guideUrl}</a>, rồi dán vào ô giá trị bên dưới ({template.secretPlaceholder}).</p>}
      <h3 className="agent-dialog-title"><AgentGlyph name={stdio ? 'terminal' : 'globe'} size={15} />Máy chủ</h3>
      <label>Tên<input autoFocus={!template} value={name} maxLength={60} placeholder="Ví dụ Tài liệu công ty" onChange={e => setName(e.target.value)} /></label>
      <label>Loại kết nối<Select value={kind} onChange={e => { setKind(e.target.value as AgentAppKind); setRows([]); setConfirmed(false); }}>
        {(Object.keys(KIND_LABEL) as AgentAppKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</Select></label>
      {stdio ? <>
        <label>Lệnh<input value={command} maxLength={512} spellCheck={false} placeholder="Ví dụ npx" onChange={e => setCommand(e.target.value)} /></label>
        <label>Đối số (mỗi dòng một đối số)<textarea rows={3} value={args} spellCheck={false} onChange={e => setArgs(e.target.value)} /></label>
        {preview && <div><small>Lệnh đầy đủ sẽ chạy:</small><pre className="agent-app-command">{preview}</pre></div>}
      </> : <label>Địa chỉ máy chủ<input value={url} maxLength={500} spellCheck={false} placeholder="https://…/mcp" onChange={e => setUrl(e.target.value)} /></label>}
      <h3 className="agent-dialog-title"><AgentGlyph name="key" size={15} />Xác thực</h3>
      <fieldset className="agent-app-secrets"><legend>{secretLabel} <small><AgentGlyph name="lock" size={12} /> giá trị được cất trong kho khóa, app không đọc ngược lại</small></legend>
        {rows.map((r, i) => <div key={i} className="agent-app-secret-row">
          <input aria-label="Tên" value={r.name} maxLength={64} spellCheck={false} placeholder={stdio ? 'API_KEY' : 'Authorization'} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
          <span className="agent-app-secret-value">
            <input aria-label="Giá trị" type={shown.has(i) ? 'text' : 'password'} autoComplete="off" autoFocus={!!template && i === 0} value={r.value} maxLength={4096} placeholder={r.kept ? 'Để trống để giữ giá trị đã lưu' : template && r.name === template.secretName ? template.secretPlaceholder : stdio ? 'Giá trị' : 'Bearer …'} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
            <button type="button" className="agent-app-icon-button" aria-label={shown.has(i) ? 'Ẩn giá trị' : 'Hiện giá trị'} aria-pressed={shown.has(i)} title={shown.has(i) ? 'Ẩn giá trị' : 'Hiện giá trị'} onClick={() => setShown(toggled(shown, i))}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{shown.has(i) && <path d="M4 4l16 16" />}
              </svg>
            </button>
          </span>
          <button type="button" className="agent-app-icon-button" aria-label={stdio ? `Bỏ biến ${r.name || i + 1}` : 'Bỏ header'} title={stdio ? 'Bỏ biến' : 'Bỏ header'} onClick={() => { setRows(rows.filter((_, j) => j !== i)); setShown(new Set()); }}><Icon name="trash" size={16} /></button>
        </div>)}
        <div className="agent-header-actions">
          {rows.length < 20 && <button type="button" className="chat-secondary-button agent-app-add-row" onClick={() => setRows([...rows, { name: '', value: '', kept: false }])}><AgentGlyph name="plus" size={14} />{stdio ? 'Thêm biến môi trường' : 'Thêm header'}</button>}
          {!stdio && <span className="agent-preset-chips" role="group" aria-label="Gợi ý header">
            {HEADER_PRESETS.map(p => <button key={p.name} type="button" className="agent-chip" title={p.hint} onClick={() => addPreset(p.name)}>{p.label}</button>)}
          </span>}
        </div>
      </fieldset>
      {!stdio && <div className="agent-google-note"><AgentGlyph name="google" size={16} /><span><strong>Đăng nhập bằng Google · sắp có</strong>Chưa dùng được: cần máy chủ MCP Google chính thức và quyền (scope) riêng. Hiện chỉ dùng token tĩnh; OAuth (Google, Canva…) chưa được hỗ trợ.</span></div>}
      <h3 className="agent-dialog-title"><AgentGlyph name="shield" size={15} />An toàn</h3>
      {stdio && <p className="agent-app-warning" role="alert"><strong>Cảnh báo an toàn.</strong> Lệnh ở trên sẽ chạy trực tiếp trên máy bạn với đầy đủ quyền của tài khoản bạn (đọc, ghi, xóa tệp, truy cập mạng). Chỉ dùng lệnh bạn tin tưởng. App không tự cài gói nào.</p>}
      <label className="agent-app-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
        <span>{stdio ? 'Tôi đã đọc lệnh đầy đủ ở trên và đồng ý cho nó chạy trên máy này.' : 'Tôi hiểu Agent có thể đọc và ghi dữ liệu trong ứng dụng này theo quyền của token/máy chủ.'} Ứng dụng sẽ ở trạng thái tắt cho tới khi tôi bật.</span></label>
      {error && <p className="zalo-settings-error" role="alert">{error}</p>}
      <div className="key-dialog-actions">
        <button type="button" className="chat-secondary-button" onClick={onBack ?? onClose}>{onBack ? 'Quay lại' : 'Hủy'}</button>
        <button type="submit" className="button button-primary" disabled={busy || !confirmed}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
      </div>
    </form>
  </>;
}

type CardProps = {
  name: string; description: string; color: string; logo?: string; plug?: boolean; google?: boolean; note?: string; app?: AgentApp; locked?: boolean; busy: boolean; desktop: boolean;
  onAdd?: () => void; onToggle?: () => void; onEdit?: () => void; onTest?: () => void; onRemove?: () => void;
};

// Logo nhúng sẵn trong bundle (nguồn và giấy phép: app-logos/LOGOS.md); không tải từ mạng.
const LOGOS = import.meta.glob<string>('./app-logos/*.svg', { eager: true, query: '?url', import: 'default' });
const logoUrl = (key?: string) => key ? LOGOS[`./app-logos/${key}.svg`] : undefined;

function AppIcon({ name, color, logo, plug, google }: { name: string; color: string; logo?: string; plug?: boolean; google?: boolean }) {
  const [failed, setFailed] = useState(false);
  const url = logoUrl(logo);
  return <span className="agent-app-icon" style={{ background: color }} aria-hidden="true">
    {google ? <AgentGlyph name="google" size={22} /> : plug ? <Icon name="link" size={22} /> : url && !failed ? <img src={url} alt="" draggable={false} onError={() => setFailed(true)} /> : name.charAt(0)}
  </span>;
}

function AppCard({ name, description, color, logo, plug, google, note, app, locked, busy, desktop, onAdd, onToggle, onEdit, onTest, onRemove }: CardProps) {
  const icon = <AppIcon name={name} color={color} logo={logo} plug={plug} google={google} />;
  const text = <span className="agent-card-text"><strong title={name}>{name}</strong><small title={description}>{description}</small></span>;
  if (locked) return <div className="agent-card agent-card-locked" aria-disabled="true">
    <div className="agent-card-top">{icon}{text}</div>
    <div className="agent-card-foot"><span className="agent-app-badge"><AgentGlyph name="lock" size={12} />{note ?? 'Cần OAuth · sắp có'}</span></div>
  </div>;
  if (!app) return <button type="button" className="agent-card agent-card-add" disabled={!desktop} aria-label={`Thêm ${name}`} onClick={onAdd}>
    <span className="agent-card-top">{icon}{text}<b aria-hidden="true">+</b></span>
  </button>;
  const status = statusOf(app);
  const check = app.lastCheck;
  return <div className={`agent-card agent-card-added agent-card-${status.tone}`}>
    <div className="agent-card-top">{icon}{text}</div>
    <div className="agent-card-meta">
      <span className="agent-app-badge"><AgentGlyph name={app.kind === 'stdio' ? 'terminal' : 'globe'} size={12} />{app.kind}</span>
      <span className={`agent-check ${check ? (check.ok ? 'ok' : 'bad') : ''}`} title={check?.message}>
        <AgentGlyph name={check ? (check.ok ? 'check' : 'alert') : 'clock'} size={12} />{check ? `${check.ok ? 'Kiểm tra OK' : 'Kiểm tra lỗi'} · ${ago(check.at)}` : 'Chưa kiểm tra'}
      </span>
    </div>
    <div className="agent-card-foot">
      <span className={`agent-app-status ${status.tone}`} title={status.title}>{busy ? 'Đang xử lý…' : status.label}</span>
      <label className="agent-app-switch" title={app.enabled ? 'Tắt ứng dụng' : 'Bật ứng dụng'}>
        <input type="checkbox" role="switch" checked={app.enabled} disabled={busy} aria-label={`${app.enabled ? 'Tắt' : 'Bật'} ${app.name}`} onChange={onToggle} /><i aria-hidden="true" />
      </label>
      <ItemMenu app={app} disabled={busy} onEdit={onEdit!} onTest={onTest!} onRemove={onRemove!} />
    </div>
  </div>;
}

export function AgentAppsSettings() {
  const { apps, error: loadError, loaded } = useAgentApps();
  const ai = useAi();
  const [dialog, setDialog] = useState<{ app: AgentApp; template: AgentAppTemplate | null } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  async function act(id: string, work: () => Promise<unknown>) {
    setBusy(id); setError('');
    try { await work(); } catch (e) { setError(typeof e === 'string' ? e : 'Thao tác không thành công.'); }
    finally { setBusy(''); }
  }
  useEffect(() => { void refreshProviders(); }, []);
  const claudeReady = ai.providers.some(p => MCP_PROVIDERS.includes(p.id) && p.installed);
  const desktop = isTauri();
  const cardActions = (app: AgentApp) => ({
    busy: busy === app.id, desktop, app,
    onToggle: () => void act(app.id, () => agentApps.setEnabled(app.id, !app.enabled)),
    onEdit: () => setDialog({ app, template: AGENT_APP_TEMPLATES.find(t => t.name.toLowerCase() === app.name.toLowerCase()) ?? null }),
    onTest: () => void act(app.id, () => agentApps.test(app.id)),
    onRemove: () => { if (window.confirm(`Xóa “${app.name}” và token đã lưu của ứng dụng này?`)) void act(app.id, () => agentApps.remove(app.id)); },
  });
  return <section className="service-category agent-apps"><h2>Ứng dụng cho Agent</h2>
    <p className="agent-app-note agent-app-intro">Kết nối máy chủ MCP để Agent trong app dùng công cụ của ứng dụng khác. Ứng dụng mới luôn tắt cho tới khi bạn bật.</p>
    <details className="agent-app-details"><summary>Xem chi tiết</summary>
    <ul className="agent-facts" aria-label="Lưu ý">
      <li title="Cấu hình lưu trên máy này, không đồng bộ lên máy chủ."><AgentGlyph name="device" size={13} />Cấu hình lưu trên máy</li>
      <li title="Token chỉ lưu trong kho khóa của hệ điều hành."><AgentGlyph name="lock" size={13} />Token trong kho khóa</li>
      <li title="Ứng dụng mới luôn tắt cho tới khi bạn bật."><AgentGlyph name="power" size={13} />Ứng dụng mới luôn tắt</li>
      <li className={claudeReady ? '' : 'warn'} title={`Codex và Gemini CLI chưa hỗ trợ.${claudeReady ? '' : ' Chưa thấy Claude Code trên máy này.'}`}><AgentGlyph name={claudeReady ? 'check' : 'alert'} size={13} />Chỉ Claude Code{claudeReady ? '' : ' (chưa cài)'}</li>
    </ul></details>
    <div className="agent-apps-toolbar">
      <span className="agent-apps-count">Đã thêm ({apps.length})</span>
      <button type="button" className="chat-secondary-button" disabled={!desktop} onClick={() => setAdding(true)}>+ Thêm ứng dụng</button>
    </div>
    {!desktop && <p className="agent-app-note">Cần mở bằng app desktop để thêm và quản lý ứng dụng cho Agent.</p>}
    {loaded && desktop && apps.length === 0 && !loadError && <p className="agent-apps-empty-line">Chưa có ứng dụng nào được thêm. Agent chỉ dùng được ứng dụng sau khi bạn thêm và bật.</p>}
    {apps.length > 0 && <div className="agent-app-group">
      <div className="settings-card-grid">
        {apps.map(a => { const t = AGENT_APP_TEMPLATES.find(x => x.name.toLowerCase() === a.name.toLowerCase());
          return <AppCard key={a.id} name={a.name} description={a.kind === 'stdio' ? commandLine(a.command ?? '', a.args) : a.url ?? ''} color={t?.color ?? CUSTOM_COLOR} logo={t?.logo} plug={!t} {...cardActions(a)} />; })}
      </div></div>}
    {(error || loadError) && <p className="zalo-settings-error" role="alert">{error || loadError}</p>}
    {adding && <AddAppDialog apps={apps} desktop={desktop} onClose={() => setAdding(false)} />}
    {dialog && <AppDialog key={dialog.app.id} app={dialog.app} template={dialog.template} onClose={() => setDialog(null)} />}
  </section>;
}
