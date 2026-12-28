import { confirmDialog } from '@/shared/confirm';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import {
  AGENT_APP_GROUPS,
  AGENT_APP_TEMPLATES,
  OAUTH_ONLY_APPS,
  agentApps,
  commandLine,
  hasControlChars,
  parseArgs,
  useAgentApps,
  type AgentApp,
  type AgentAppKind,
  type AgentAppTemplate,
} from '@/features/ai/agentApps';
import { MCP_PROVIDERS, refreshProviders, useAi } from '@/features/ai/aiCli';
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AgentGlyph } from './AgentAppIcons';

/** Gợi ý tên header phổ biến; chỉ điền tên, giá trị do người dùng nhập. */
const HEADER_PRESETS = [
  { name: 'Authorization', label: 'Authorization: Bearer …', hint: 'Dán giá trị dạng Bearer <token>' },
  { name: 'X-API-Key', label: 'X-API-Key', hint: 'Khóa API đặt trong header X-API-Key' },
];
const ago = (at: number) => {
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - (at > 1e12 ? at / 1000 : at)));
  return seconds < 60
    ? 'vừa xong'
    : seconds < 3600
      ? `${Math.floor(seconds / 60)} phút trước`
      : seconds < 86400
        ? `${Math.floor(seconds / 3600)} giờ trước`
        : `${Math.floor(seconds / 86400)} ngày trước`;
};

const KIND_LABEL: Record<AgentAppKind, string> = {
  http: 'Máy chủ từ xa (HTTP)',
  sse: 'Máy chủ từ xa (SSE, kiểu cũ)',
  stdio: 'Lệnh chạy trên máy (stdio)',
};
const CUSTOM_COLOR = '#53647c';
type Row = { name: string; value: string; kept: boolean };

// Lớp dùng lại. "!" ở màu/cỡ chữ của <button>/<input> vì `button { color: inherit; font-size }` và `font: inherit` toàn cục không nằm trong layer.
const iconButton =
  'grid size-8 flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 text-[#53647c]! hover:bg-[#e4eaf5] hover:text-[#075ce5]! focus-visible:outline-2! focus-visible:outline-offset-1! focus-visible:outline-[#1768ef]! dark:hover:bg-(--raised)';
const groupTitle = 'm-0 mb-2.5 text-[14px] text-[#53647c] dark:text-(--muted)!';
const dialogGrid = 'grid grid-cols-2 gap-2.5 auto-rows-fr max-[640px]:grid-cols-1';
const fact =
  'inline-flex items-center gap-1.5 rounded-full border border-[#dfe6ef] bg-[#f5f8fc] px-2.5 py-1 text-[12.5px] text-[#35455e] dark:border-(--line) dark:bg-(--raised) dark:text-(--muted)';
const factWarn =
  'inline-flex items-center gap-1.5 rounded-full border border-[#f1d9a8] bg-[#fff8e8] px-2.5 py-1 text-[12.5px] text-[#8a5a00] dark:border-(--line) dark:bg-(--raised) dark:text-(--muted)';
const labelCls = 'grid gap-1.5 text-[13px]';
// "!" ở cỡ chữ vì `font: inherit` toàn cục không nằm trong layer.
const inputCls =
  'box-border h-9! w-full min-w-0 rounded-lg border border-(--blue-line) px-2.5 text-[13px]! dark:border-(--line) dark:bg-(--raised) dark:text-(--ink)';
const dialogHead = 'mb-3.5 flex items-center gap-3';
const dialogTitle =
  'mt-1.5 -mb-0.5 flex items-center gap-1.5 border-t border-[#e6ebf3] pt-2.5 text-[13px] font-bold text-[#35455e] first-of-type:border-t-0 first-of-type:pt-0 dark:border-(--line) dark:text-(--ink)';
const dialogAction = 'min-h-9! rounded-lg! px-4! text-[13px]!';
const note = 'm-0 text-[14px] leading-normal text-[#53647c] dark:text-(--muted)';
// Dòng chú thích nằm trực tiếp trong mục "Ứng dụng cho Agent": `.settings-content > section > p` (màu #687386) còn hiệu lực nên cần "!".
const pageLine = 'text-[#687386]! dark:text-(--muted)!';
const dialogBase =
  'm-auto box-border rounded-[14px] border border-(--line) bg-white p-0 text-[13px] shadow-[0_18px_54px_rgba(20,30,60,.24)] backdrop:bg-[rgba(17,22,18,.42)] dark:bg-(--surface) dark:text-(--ink) [&_h2]:text-[18px] [&_h2]:text-(--ink)';
const EDIT_DIALOG = dialogBase + ' max-h-[calc(100vh-48px)] w-[min(560px,calc(100%_-_32px))] overflow-auto';
const ADD_DIALOG =
  dialogBase + ' max-h-[85dvh] w-[min(740px,calc(100%_-_32px))] overflow-hidden open:flex open:flex-col';
const errorLine = 'm-0 my-3 text-sm text-[#b42318]';
const primaryBtn =
  ui.btnPrimaryTone +
  ' inline-flex cursor-pointer items-center justify-center gap-[7px] border font-semibold disabled:cursor-not-allowed disabled:opacity-50';
const EDIT_BODY = 'p-6';
const ADD_BODY = 'flex min-h-0 flex-auto flex-col overflow-y-auto px-6 pt-5 pb-6 max-[640px]:p-4';
const badge =
  'inline-flex flex-none items-center gap-[5px] rounded-full bg-[#eef0f5] py-[3px] text-[11.5px] whitespace-nowrap text-[#5b6475]';

function statusOf(app: AgentApp): { label: string; tone: 'on' | 'off' | 'error'; title: string } {
  const failed = app.lastCheck && !app.lastCheck.ok;
  const target = app.kind === 'stdio' ? commandLine(app.command ?? '', app.args) : (app.url ?? '');
  const base = `${KIND_LABEL[app.kind]}\n${target}`;
  if (failed) return { label: 'Lỗi', tone: 'error', title: `${base}\nLỗi: ${app.lastCheck?.message ?? ''}` };
  return { label: app.enabled ? 'Bật' : 'Tắt', tone: app.enabled ? 'on' : 'off', title: base };
}

/** Menu "…" của mục đã thêm: sửa, kiểm tra, xóa. */
function ItemMenu({
  app,
  disabled,
  onEdit,
  onTest,
  onRemove,
}: {
  app: AgentApp;
  disabled: boolean;
  onEdit: () => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const open = pos !== null;
  const box = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setPos(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      const node = event.target as Node;
      if (!box.current?.contains(node) && !list.current?.contains(node)) setPos(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPos(null);
        trigger.current?.focus();
      }
    };
    const move = () => setPos(null);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', move);
    window.addEventListener('scroll', move, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', move);
      window.removeEventListener('scroll', move, true);
    };
  }, [open]);
  useEffect(() => {
    list.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [open]);
  function toggle() {
    if (open) {
      close();
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const height = 124;
    const top = rect.bottom + 4 + height > window.innerHeight ? Math.max(8, rect.top - 4 - height) : rect.bottom + 4;
    setPos({ top, right: Math.max(8, window.innerWidth - rect.right) });
  }
  const pick = (fn: () => void) => () => {
    close();
    fn();
  };
  return (
    <span className="relative flex-none" ref={box}>
      <button
        type="button"
        ref={trigger}
        className="grid size-[30px] flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-[20px]! leading-none! text-[#4a5367]! hover:bg-[#e4eaf5] hover:text-[#075ce5]! aria-expanded:bg-[#e4eaf5] aria-expanded:text-[#075ce5]! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-[#1768ef]!"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Tùy chọn ${app.name}`}
        onClick={toggle}
      >
        <Icon name="more" size={18} />
      </button>
      {pos &&
        createPortal(
          <span
            className="fixed z-2000 grid min-w-[120px] rounded-[10px] border border-[#dfe4ee] bg-white p-1 shadow-[0_8px_24px_rgba(20,30,60,.16)] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) [&>button]:cursor-pointer [&>button]:rounded-md [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-2.5 [&>button]:py-[7px] [&>button]:text-left [&>button]:text-[13px]! [&>button]:hover:bg-[#eef3fc] dark:[&>button]:hover:bg-(--raised)"
            role="menu"
            ref={list}
            style={{ top: pos.top, right: pos.right }}
          >
            <button type="button" role="menuitem" onClick={pick(onEdit)}>
              Sửa
            </button>
            <button type="button" role="menuitem" onClick={pick(onTest)}>
              Kiểm tra
            </button>
            <button type="button" role="menuitem" className="text-[#c0392b]!" onClick={pick(onRemove)}>
              Xóa
            </button>
          </span>,
          document.body,
        )}
    </span>
  );
}

/** Vỏ hộp thoại modal: Esc/click nền/nút đóng, aria-modal, trả focus về phần tử đã mở hộp. */
function DialogShell({
  className,
  bodyClass,
  titleId,
  onClose,
  children,
}: {
  className: string;
  bodyClass: string;
  titleId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={bodyClass}>{children}</div>
    </dialog>
  );
}

/** Hộp sửa một ứng dụng đã thêm. */
function AppDialog({
  app,
  template,
  onClose,
}: {
  app: AgentApp;
  template: AgentAppTemplate | null;
  onClose: () => void;
}) {
  const titleId = useId();
  return (
    <DialogShell className={EDIT_DIALOG} bodyClass={EDIT_BODY} titleId={titleId} onClose={onClose}>
      <AppForm app={app} template={template} titleId={titleId} onClose={onClose} />
    </DialogShell>
  );
}

/** Danh mục chọn ứng dụng và form nhập token/cấu hình trong cùng một popup. */
function AddAppDialog({ apps, desktop, onClose }: { apps: AgentApp[]; desktop: boolean; onClose: () => void }) {
  const titleId = useId();
  const [step, setStep] = useState<{ template: AgentAppTemplate | null } | null>(null);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const match = (...texts: string[]) => !needle || texts.some((text) => text.toLowerCase().includes(needle));
  const taken = new Set(apps.map((app) => app.name.toLowerCase()));
  const showCustomCard = match('Tùy chỉnh', 'MCP server của bạn', 'máy chủ');
  const showGoogleCard = match('Google', 'Đăng nhập');
  const sections = AGENT_APP_GROUPS.map((group) => ({
    group,
    items: AGENT_APP_TEMPLATES.filter(
      (appTemplate) =>
        appTemplate.group === group.id &&
        !taken.has(appTemplate.name.toLowerCase()) &&
        match(appTemplate.name, appTemplate.description),
    ),
    locked: OAUTH_ONLY_APPS.filter(
      (oAuthOnlyApp) => oAuthOnlyApp.group === group.id && match(oAuthOnlyApp.name, oAuthOnlyApp.description),
    ),
  })).filter((state) => state.items.length || state.locked.length);
  const nothing = !sections.length && !showCustomCard && !showGoogleCard;
  return (
    <DialogShell className={ADD_DIALOG} bodyClass={ADD_BODY} titleId={titleId} onClose={onClose}>
      {step ? (
        <AppForm
          key={step.template?.id ?? 'custom'}
          app={null}
          template={step.template}
          titleId={titleId}
          onClose={onClose}
          onBack={() => setStep(null)}
        />
      ) : (
        <>
          <header className={dialogHead + ' flex-none justify-between'}>
            <h2 className="m-0!" id={titleId}>
              Thêm ứng dụng
            </h2>
            <button type="button" className={iconButton} aria-label="Đóng" title="Đóng" onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
          </header>
          <input
            type="search"
            className="mb-3.5 box-border h-[38px] w-full flex-none rounded-[10px] border border-[#dfe6ef] px-3 text-[13px]"
            aria-label="Tìm ứng dụng cho Agent"
            placeholder="Tìm ứng dụng"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="block min-h-0">
            {sections.map(({ group, items, locked }) => (
              <div key={group.id} className="mb-5.5">
                <h3 className={groupTitle}>{group.label}</h3>
                <div className={dialogGrid}>
                  {items.map((appTemplate) => (
                    <AppCard
                      key={appTemplate.id}
                      name={appTemplate.name}
                      description={appTemplate.description}
                      color={appTemplate.color}
                      logo={appTemplate.logo}
                      busy={false}
                      desktop={desktop}
                      onAdd={() => setStep({ template: appTemplate })}
                    />
                  ))}
                  {locked.map((oAuthOnlyApp) => (
                    <AppCard
                      key={oAuthOnlyApp.id}
                      name={oAuthOnlyApp.name}
                      description={oAuthOnlyApp.description}
                      color={oAuthOnlyApp.color}
                      logo={oAuthOnlyApp.logo}
                      locked
                      busy={false}
                      desktop={desktop}
                    />
                  ))}
                </div>
              </div>
            ))}
            {(showCustomCard || showGoogleCard) && (
              <div className="mb-5.5">
                <h3 className={groupTitle}>Tùy chỉnh</h3>
                <div className={dialogGrid}>
                  {showCustomCard && (
                    <AppCard
                      name="Tùy chỉnh (MCP server của bạn)"
                      description="Tự nhập địa chỉ máy chủ MCP hoặc lệnh chạy trên máy."
                      color={CUSTOM_COLOR}
                      plug
                      busy={false}
                      desktop={desktop}
                      onAdd={() => setStep({ template: null })}
                    />
                  )}
                  {showGoogleCard && (
                    <AppCard
                      name="Đăng nhập Google"
                      description="Lấy token Google làm header Authorization cho máy chủ MCP Google của bạn."
                      color="#4285f4"
                      google
                      note="Đăng nhập Google · sắp có"
                      locked
                      busy={false}
                      desktop={desktop}
                    />
                  )}
                </div>
              </div>
            )}
            {nothing && <p className={note + ' mb-3 text-[13px]'}>Không có ứng dụng phù hợp.</p>}
          </div>
        </>
      )}
    </DialogShell>
  );
}

/** Form nhập token/URL/lệnh cho một ứng dụng (mẫu, tùy chỉnh hoặc sửa). */
function AppForm({
  app,
  template,
  titleId,
  onClose,
  onBack,
}: {
  app: AgentApp | null;
  template: AgentAppTemplate | null;
  titleId: string;
  onClose: () => void;
  onBack?: () => void;
}) {
  const [name, setName] = useState(app?.name ?? template?.name ?? '');
  const [kind, setKind] = useState<AgentAppKind>(app?.kind ?? template?.kind ?? 'http');
  const [url, setUrl] = useState(app?.url ?? template?.url ?? '');
  const [command, setCommand] = useState(app?.command ?? template?.command ?? '');
  const [args, setArgs] = useState((app?.args ?? template?.args ?? []).join('\n'));
  const [rows, setRows] = useState<Row[]>(
    app
      ? app.secretNames.map((name) => ({ name: name, value: '', kept: true }))
      : template
        ? [{ name: template.secretName, value: '', kept: false }]
        : [],
  );
  const [shown, setShown] = useState<Set<number>>(new Set());
  const toggled = (set: Set<number>, index: number) => {
    const next = new Set(set);
    if (!next.delete(index)) next.add(index);
    return next;
  };
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stdio = kind === 'stdio';
  const argList = parseArgs(args);
  const preview = stdio && command.trim() ? commandLine(command.trim(), argList) : '';
  function problem(): string {
    if (!name.trim()) return 'Nhập tên ứng dụng.';
    const fields = [name, url, command, ...argList, ...rows.flatMap((row) => [row.name, row.value])];
    if (fields.some(hasControlChars) || args.split('\n').some(hasControlChars))
      return 'Không dùng ký tự điều khiển trong các ô nhập.';
    if (stdio && !command.trim()) return 'Nhập lệnh cần chạy.';
    if (!stdio && !url.trim()) return 'Nhập địa chỉ máy chủ (https://…).';
    if (rows.some((row) => !row.name.trim())) return 'Mỗi mục bí mật cần có tên.';
    return '';
  }
  async function submit() {
    const issue = problem();
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await agentApps.save({
        id: app?.id,
        name: name.trim(),
        kind,
        url: stdio ? undefined : url.trim(),
        command: stdio ? command.trim() : undefined,
        args: stdio ? argList : undefined,
        secrets: rows.map((row) => ({ name: row.name.trim(), value: row.value })),
        confirmed,
      });
      onClose();
    } catch (error) {
      setError(typeof error === 'string' ? error : 'Không lưu được ứng dụng.');
    } finally {
      setBusy(false);
    }
  }
  const secretLabel = stdio ? 'Biến môi trường' : 'Header xác thực';
  const setRow = (index: number, patch: Partial<Row>) =>
    setRows(rows.map((row, innerIndex) => (innerIndex === index ? { ...row, ...patch } : row)));
  function addPreset(preset: string) {
    if (rows.some((row) => row.name.trim().toLowerCase() === preset.toLowerCase())) return;
    const empty = rows.findIndex((row) => !row.name.trim() && !row.kept);
    if (empty >= 0) setRow(empty, { name: preset });
    else if (rows.length < 20) setRows([...rows, { name: preset, value: '', kept: false }]);
  }
  return (
    <>
      <header className={dialogHead}>
        {onBack && (
          <button
            type="button"
            className={iconButton}
            aria-label="Quay lại danh mục"
            title="Quay lại danh mục"
            onClick={onBack}
          >
            <span className="inline-grid rotate-90">
              <Icon name="chevron" size={18} />
            </span>
          </button>
        )}
        <AppIcon
          name={name || 'MCP'}
          color={template?.color ?? CUSTOM_COLOR}
          logo={template?.logo}
          plug={!template}
          head
        />
        <h2 className="m-0!" id={titleId}>
          {app ? `Sửa ${app.name}` : template ? `Thêm ${template.name}` : 'Thêm máy chủ MCP của bạn'}
        </h2>
      </header>
      <form
        className="flex flex-col items-stretch gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {template && !app && (
          <p className={note + ' text-[13px]'}>
            Tạo token tại{' '}
            <a href={template.guideUrl} target="_blank" rel="noopener noreferrer">
              {template.guideUrl}
            </a>
            , rồi dán vào ô giá trị bên dưới ({template.secretPlaceholder}).
          </p>
        )}
        <h3 className={dialogTitle}>
          <AgentGlyph name={stdio ? 'terminal' : 'globe'} size={15} />
          Máy chủ
        </h3>
        <label className={labelCls}>
          Tên
          <input
            className={inputCls}
            autoFocus={!template}
            value={name}
            maxLength={60}
            placeholder="Ví dụ Tài liệu công ty"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className={labelCls}>
          Loại kết nối
          <Select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as AgentAppKind);
              setRows([]);
              setConfirmed(false);
            }}
          >
            {(Object.keys(KIND_LABEL) as AgentAppKind[]).map((appKind) => (
              <option key={appKind} value={appKind}>
                {KIND_LABEL[appKind]}
              </option>
            ))}
          </Select>
        </label>
        {stdio ? (
          <>
            <label className={labelCls}>
              Lệnh
              <input
                className={inputCls}
                value={command}
                maxLength={512}
                spellCheck={false}
                placeholder="Ví dụ npx"
                onChange={(event) => setCommand(event.target.value)}
              />
            </label>
            <label className={labelCls}>
              Đối số (mỗi dòng một đối số)
              <textarea
                className="w-full resize-y rounded-lg border border-(--blue-line) px-2.5 py-2 text-[13px]!"
                rows={3}
                value={args}
                spellCheck={false}
                onChange={(event) => setArgs(event.target.value)}
              />
            </label>
            {preview && (
              <div>
                <small>Lệnh đầy đủ sẽ chạy:</small>
                <pre className="m-0 mt-1 rounded-lg bg-[#f3f5f9] px-3 py-2.5 text-[13px] break-all whitespace-pre-wrap [overflow-wrap:anywhere] dark:bg-(--raised) dark:text-(--muted)">
                  {preview}
                </pre>
              </div>
            )}
          </>
        ) : (
          <label className={labelCls}>
            Địa chỉ máy chủ
            <input
              className={inputCls}
              value={url}
              maxLength={500}
              spellCheck={false}
              placeholder="https://…/mcp"
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
        )}
        <h3 className={dialogTitle}>
          <AgentGlyph name="key" size={15} />
          Xác thực
        </h3>
        <fieldset className="m-0 grid gap-2 rounded-[10px] border border-(--line) px-3 py-2.5 text-[14px]">
          <legend className="px-1 text-[13px] text-[#53647c] dark:text-(--ink)">
            {secretLabel}{' '}
            <small className="ml-1.5 inline-flex items-center gap-1 text-[12px] font-normal text-[#6b7a90]">
              <AgentGlyph name="lock" size={12} /> giá trị được cất trong kho khóa, app không đọc ngược lại
            </small>
          </legend>
          {rows.map((row, index) => (
            <div
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_32px] items-center gap-2 max-[640px]:grid-cols-[minmax(0,1fr)_32px] max-[640px]:[&>input]:col-[1/-1]"
            >
              <input
                className={inputCls}
                aria-label="Tên"
                value={row.name}
                maxLength={64}
                spellCheck={false}
                placeholder={stdio ? 'API_KEY' : 'Authorization'}
                onChange={(event) =>
                  setRows(
                    rows.map((row, innerIndex) => (innerIndex === index ? { ...row, name: event.target.value } : row)),
                  )
                }
              />
              <span className="relative block min-w-0">
                <input
                  className={inputCls + ' pr-9!'}
                  aria-label="Giá trị"
                  type={shown.has(index) ? 'text' : 'password'}
                  autoComplete="off"
                  autoFocus={!!template && index === 0}
                  value={row.value}
                  maxLength={4096}
                  placeholder={
                    row.kept
                      ? 'Để trống để giữ giá trị đã lưu'
                      : template && row.name === template.secretName
                        ? template.secretPlaceholder
                        : stdio
                          ? 'Giá trị'
                          : 'Bearer …'
                  }
                  onChange={(event) =>
                    setRows(
                      rows.map((row, innerIndex) =>
                        innerIndex === index ? { ...row, value: event.target.value } : row,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className={iconButton + ' absolute top-0.5 right-0.5'}
                  aria-label={shown.has(index) ? 'Ẩn giá trị' : 'Hiện giá trị'}
                  aria-pressed={shown.has(index)}
                  title={shown.has(index) ? 'Ẩn giá trị' : 'Hiện giá trị'}
                  onClick={() => setShown(toggled(shown, index))}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {shown.has(index) && <path d="M4 4l16 16" />}
                  </svg>
                </button>
              </span>
              <button
                type="button"
                className={iconButton}
                aria-label={stdio ? `Bỏ biến ${row.name || index + 1}` : 'Bỏ header'}
                title={stdio ? 'Bỏ biến' : 'Bỏ header'}
                onClick={() => {
                  setRows(rows.filter((_row, innerIndex) => innerIndex !== index));
                  setShown(new Set());
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            {rows.length < 20 && (
              <button
                type="button"
                className={ui.btnSecondary + ' inline-flex min-h-[30px]! items-center gap-[5px] px-2.5! text-[12.5px]!'}
                onClick={() => setRows([...rows, { name: '', value: '', kept: false }])}
              >
                <AgentGlyph name="plus" size={14} />
                {stdio ? 'Thêm biến môi trường' : 'Thêm header'}
              </button>
            )}
            {!stdio && (
              <span className="inline-flex flex-wrap gap-1.5" role="group" aria-label="Gợi ý header">
                {HEADER_PRESETS.map((part) => (
                  <button
                    key={part.name}
                    type="button"
                    className="cursor-pointer rounded-full border border-[#cbd5e4] bg-white px-2.5 py-1 text-[12px]! text-[#35455e]! hover:border-[#9fbfff] hover:bg-[#f6f9ff] hover:text-[#175cd3]! focus-visible:outline-2! focus-visible:outline-offset-1! focus-visible:outline-[#1768ef]!"
                    title={part.hint}
                    onClick={() => addPreset(part.name)}
                  >
                    {part.label}
                  </button>
                ))}
              </span>
            )}
          </div>
        </fieldset>
        {!stdio && (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-dashed border-[#cbd5e4] bg-[#f7f8fb] px-3 py-2.5 text-[12.5px] leading-normal text-[#6b7a90] opacity-85 dark:border-(--line) dark:bg-(--raised) dark:text-(--muted) [&>span]:grid [&>span]:gap-0.5 [&>svg]:mt-0.5 [&_strong]:text-[#53647c] dark:[&_strong]:text-(--ink)">
            <AgentGlyph name="google" size={16} />
            <span>
              <strong>Đăng nhập bằng Google · sắp có</strong>Chưa dùng được: cần máy chủ MCP Google chính thức và quyền
              (scope) riêng. Hiện chỉ dùng token tĩnh; OAuth (Google, Canva…) chưa được hỗ trợ.
            </span>
          </div>
        )}
        <h3 className={dialogTitle}>
          <AgentGlyph name="shield" size={15} />
          An toàn
        </h3>
        {stdio && (
          <p
            className="m-0 rounded-[10px] border border-[#f1d9a8] bg-[#fff8e8] px-3 py-2.5 text-[13px] leading-normal"
            role="alert"
          >
            <strong>Cảnh báo an toàn.</strong> Lệnh ở trên sẽ chạy trực tiếp trên máy bạn với đầy đủ quyền của tài khoản
            bạn (đọc, ghi, xóa tệp, truy cập mạng). Chỉ dùng lệnh bạn tin tưởng. App không tự cài gói nào.
          </p>
        )}
        <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-normal">
          <input
            className="m-0! mt-0.5! size-4.5! min-w-4.5! flex-[0_0_18px]! cursor-pointer appearance-auto! rounded-sm! p-0! accent-[#1768ef]"
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            {stdio
              ? 'Tôi đã đọc lệnh đầy đủ ở trên và đồng ý cho nó chạy trên máy này.'
              : 'Tôi hiểu Agent có thể đọc và ghi dữ liệu trong ứng dụng này theo quyền của token/máy chủ.'}{' '}
            Ứng dụng sẽ ở trạng thái tắt cho tới khi tôi bật.
          </span>
        </label>
        {error && (
          <p className={errorLine} role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary + ' ' + dialogAction} onClick={onBack ?? onClose}>
            {onBack ? 'Quay lại' : 'Hủy'}
          </button>
          <button type="submit" className={primaryBtn + ' ' + dialogAction} disabled={busy || !confirmed}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </div>
      </form>
    </>
  );
}

type CardProps = {
  name: string;
  description: string;
  color: string;
  logo?: string;
  plug?: boolean;
  google?: boolean;
  note?: string;
  app?: AgentApp;
  locked?: boolean;
  busy: boolean;
  desktop: boolean;
  onAdd?: () => void;
  onToggle?: () => void;
  onEdit?: () => void;
  onTest?: () => void;
  onRemove?: () => void;
};

// Logo nhúng sẵn trong bundle (nguồn và giấy phép: app-logos/LOGOS.md); không tải từ mạng.
const LOGOS = import.meta.glob<string>('./app-logos/*.svg', { eager: true, query: '?url', import: 'default' });
const logoUrl = (key?: string) => (key ? LOGOS[`./app-logos/${key}.svg`] : undefined);

function AppIcon({
  name,
  color,
  logo,
  plug,
  google,
  head,
}: {
  name: string;
  color: string;
  logo?: string;
  plug?: boolean;
  google?: boolean;
  head?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const url = logoUrl(logo);
  // Thẻ: chữ trắng + viền sáng bên trong; đầu hộp thoại giữ màu chữ `--ink`.
  return (
    <span
      className={
        'grid size-9 flex-none place-items-center rounded-lg text-[16px] font-bold [&_img]:block [&_img]:size-5 [&_svg]:size-5 ' +
        (head ? 'text-(--ink)' : 'text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,.14)]')
      }
      style={{ background: color }}
      aria-hidden="true"
    >
      {google ? (
        <AgentGlyph name="google" size={22} />
      ) : plug ? (
        <Icon name="link" size={22} />
      ) : url && !failed ? (
        <img src={url} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        name.charAt(0)
      )}
    </span>
  );
}

const cardBase =
  'box-border flex min-w-0 flex-col justify-between gap-2.5 rounded-[13px] border bg-white text-left text-[#16243a] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)';

function AppCard({
  name,
  description,
  color,
  logo,
  plug,
  google,
  note,
  app,
  locked,
  busy,
  desktop,
  onAdd,
  onToggle,
  onEdit,
  onTest,
  onRemove,
}: CardProps) {
  const icon = <AppIcon name={name} color={color} logo={logo} plug={plug} google={google} />;
  const text = (
    <span className="grid min-w-0 flex-1 gap-[3px]">
      <strong className="overflow-hidden text-[15px] leading-[1.3] text-ellipsis whitespace-nowrap" title={name}>
        {name}
      </strong>
      <small
        className={
          'line-clamp-2 text-[13.5px] leading-[1.4] [overflow-wrap:anywhere] dark:text-(--muted) ' +
          (locked ? 'text-[#6b7a90]' : 'text-[#53647c]')
        }
        title={description}
      >
        {description}
      </small>
    </span>
  );
  const top = 'flex min-w-0 items-start gap-3';
  if (locked)
    return (
      <div
        className={
          cardBase +
          ' min-h-[76px] cursor-not-allowed border-[#dfe6ef] bg-[#f7f8fb]! px-3.5 py-3 opacity-60 dark:bg-(--raised)! [&_strong]:text-[#6b7a90]'
        }
        aria-disabled="true"
      >
        <div className={top}>
          {icon}
          {text}
        </div>
        <div className="flex min-w-0 items-center justify-start gap-2">
          <span className={badge + ' px-2.5 normal-case'}>
            <AgentGlyph name="lock" size={12} />
            {note ?? 'Cần OAuth · sắp có'}
          </span>
        </div>
      </div>
    );
  if (!app)
    return (
      <button
        type="button"
        className={
          cardBase +
          ' group min-h-[76px] cursor-pointer border-[#dfe6ef] px-3.5 py-3 text-[length:inherit]! leading-[inherit]! text-[#16243a]! enabled:hover:border-[#9fbfff] enabled:hover:bg-[#f6f9ff] focus-visible:border-[#9fbfff] focus-visible:bg-[#f6f9ff] disabled:cursor-not-allowed disabled:opacity-60 dark:text-(--ink)! dark:enabled:hover:bg-(--raised) dark:focus-visible:bg-(--raised)'
        }
        disabled={!desktop}
        aria-label={`Thêm ${name}`}
        onClick={onAdd}
      >
        <span className={top}>
          {icon}
          {text}
          <b
            className="flex-none text-[22px] leading-none font-normal text-[#72829a] group-enabled:group-hover:text-[#175cd3]"
            aria-hidden="true"
          >
            +
          </b>
        </span>
      </button>
    );
  const status = statusOf(app);
  const check = app.lastCheck;
  const tone = { on: 'border-[#b9e3c8]', error: 'border-[#f1c3be]', off: 'border-[#dfe6ef]' }[status.tone];
  const statusTone = {
    on: 'bg-[#e3f6ea] text-[#17803d]',
    error: 'bg-[#fdeaea] text-[#c0392b]',
    off: 'bg-[#eef0f5] text-[#5b6475]',
  }[status.tone];
  return (
    <div className={cardBase + ' min-h-[112px] px-4 py-3.5 ' + tone}>
      <div className={top}>
        {icon}
        {text}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className={badge + ' px-2 lowercase'}>
          <AgentGlyph name={app.kind === 'stdio' ? 'terminal' : 'globe'} size={12} />
          {app.kind}
        </span>
        <span
          className={
            'inline-flex min-w-0 items-center gap-1 text-[12px] ' +
            (check ? (check.ok ? 'text-[#17803d]' : 'text-[#c0392b]') : 'text-[#6b7a90]')
          }
          title={check?.message}
        >
          <AgentGlyph name={check ? (check.ok ? 'check' : 'alert') : 'clock'} size={12} />
          {check ? `${check.ok ? 'Kiểm tra OK' : 'Kiểm tra lỗi'} · ${ago(check.at)}` : 'Chưa kiểm tra'}
        </span>
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2">
        <span
          className={
            'mr-auto cursor-help rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold whitespace-nowrap ' + statusTone
          }
          title={status.title}
        >
          {busy ? 'Đang xử lý…' : status.label}
        </span>
        <label
          className="relative inline-flex h-[22px] w-[38px] flex-none cursor-pointer"
          title={app.enabled ? 'Tắt ứng dụng' : 'Bật ứng dụng'}
        >
          <input
            className="peer absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed disabled:opacity-60"
            type="checkbox"
            role="switch"
            checked={app.enabled}
            disabled={busy}
            aria-label={`${app.enabled ? 'Tắt' : 'Bật'} ${app.name}`}
            onChange={onToggle}
          />
          <i
            className="pointer-events-none size-full rounded-full bg-[#c5cedb] transition-colors duration-150 peer-checked:bg-[#1768ef] peer-checked:after:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#1768ef] peer-disabled:opacity-60 after:absolute after:top-0.5 after:left-0.5 after:size-4.5 after:rounded-full after:bg-white after:transition-transform after:duration-150 after:content-['']"
            aria-hidden="true"
          />
        </label>
        <ItemMenu app={app} disabled={busy} onEdit={onEdit!} onTest={onTest!} onRemove={onRemove!} />
      </div>
    </div>
  );
}

export function AgentAppsSettings() {
  const { apps, error: loadError, loaded } = useAgentApps();
  const ai = useAi();
  const [dialog, setDialog] = useState<{ app: AgentApp; template: AgentAppTemplate | null } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  async function act<Result>(id: string, work: () => Promise<Result>) {
    setBusy(id);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(typeof error === 'string' ? error : 'Thao tác không thành công.');
    } finally {
      setBusy('');
    }
  }
  useEffect(() => {
    void refreshProviders();
  }, []);
  const claudeReady = ai.providers.some(
    (providerStatus) => MCP_PROVIDERS.includes(providerStatus.id) && providerStatus.installed,
  );
  const desktop = isTauri();
  const cardActions = (app: AgentApp) => ({
    busy: busy === app.id,
    desktop,
    app,
    onToggle: () => void act(app.id, () => agentApps.setEnabled(app.id, !app.enabled)),
    onEdit: () =>
      setDialog({
        app,
        template:
          AGENT_APP_TEMPLATES.find((appTemplate) => appTemplate.name.toLowerCase() === app.name.toLowerCase()) ?? null,
      }),
    onTest: () => void act(app.id, () => agentApps.test(app.id)),
    onRemove: async () => {
      if (await confirmDialog(`Xóa “${app.name}” và token đã lưu của ứng dụng này?`))
        void act(app.id, () => agentApps.remove(app.id));
    },
  });
  return (
    <section className="mt-7! [&>h2]:m-0 [&>h2]:mb-3 [&>h2]:text-[18px] [&>h2]:text-[#35455e] dark:[&>h2]:text-(--ink)">
      <h2>Ứng dụng cho Agent</h2>
      <p className={note + ' mb-1 ' + pageLine}>
        Kết nối máy chủ MCP để Agent trong app dùng công cụ của ứng dụng khác. Ứng dụng mới luôn tắt cho tới khi bạn
        bật.
      </p>
      <details className="mb-3 text-[13px]">
        <summary className="inline-block cursor-pointer text-[#175cd3]">Xem chi tiết</summary>
        <ul className="m-0 mb-3.5 flex list-none flex-wrap gap-x-2 gap-y-1.5 p-0" aria-label="Lưu ý">
          <li className={fact} title="Cấu hình lưu trên máy này, không đồng bộ lên máy chủ.">
            <AgentGlyph name="device" size={13} />
            Cấu hình lưu trên máy
          </li>
          <li className={fact} title="Token chỉ lưu trong kho khóa của hệ điều hành.">
            <AgentGlyph name="lock" size={13} />
            Token trong kho khóa
          </li>
          <li className={fact} title="Ứng dụng mới luôn tắt cho tới khi bạn bật.">
            <AgentGlyph name="power" size={13} />
            Ứng dụng mới luôn tắt
          </li>
          <li
            className={claudeReady ? fact : factWarn}
            title={`Gemini CLI chưa hỗ trợ.${claudeReady ? '' : ' Chưa thấy Claude Code hoặc Codex trên máy này.'}`}
          >
            <AgentGlyph name={claudeReady ? 'check' : 'alert'} size={13} />
            Claude Code và Codex{claudeReady ? '' : ' (chưa cài)'}
          </li>
        </ul>
      </details>
      <div className="mb-3 flex items-center gap-3">
        <span className="ml-auto text-[13px] font-semibold whitespace-nowrap text-[#53647c] dark:text-(--muted)">
          Đã thêm ({apps.length})
        </span>
        <button
          type="button"
          className={ui.btnSecondary + ' flex-none whitespace-nowrap'}
          disabled={!desktop}
          onClick={() => setAdding(true)}
        >
          + Thêm ứng dụng
        </button>
      </div>
      {!desktop && (
        <p className={note + ' mb-3 ' + pageLine}>Cần mở bằng app desktop để thêm và quản lý ứng dụng cho Agent.</p>
      )}
      {loaded && desktop && apps.length === 0 && !loadError && (
        <p
          className={
            'm-0 mb-3 rounded-[10px] border border-dashed border-[#cbd5e4] bg-[#f8fafd] px-3.5 py-2.5 text-[13px] leading-normal dark:border-(--line) dark:bg-(--raised) ' +
            pageLine
          }
        >
          Chưa có ứng dụng nào được thêm. Agent chỉ dùng được ứng dụng sau khi bạn thêm và bật.
        </p>
      )}
      {apps.length > 0 && (
        <div className="mb-5.5">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(max(254px,calc((100%_-_24px)/3)),1fr))] auto-rows-fr gap-3">
            {apps.map((app) => {
              const appTemplate = AGENT_APP_TEMPLATES.find(
                (appTemplate) => appTemplate.name.toLowerCase() === app.name.toLowerCase(),
              );
              return (
                <AppCard
                  key={app.id}
                  name={app.name}
                  description={app.kind === 'stdio' ? commandLine(app.command ?? '', app.args) : (app.url ?? '')}
                  color={appTemplate?.color ?? CUSTOM_COLOR}
                  logo={appTemplate?.logo}
                  plug={!appTemplate}
                  {...cardActions(app)}
                />
              );
            })}
          </div>
        </div>
      )}
      {(error || loadError) && (
        <p className={errorLine} role="alert">
          {error || loadError}
        </p>
      )}
      {adding && <AddAppDialog apps={apps} desktop={desktop} onClose={() => setAdding(false)} />}
      {dialog && (
        <AppDialog key={dialog.app.id} app={dialog.app} template={dialog.template} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}
