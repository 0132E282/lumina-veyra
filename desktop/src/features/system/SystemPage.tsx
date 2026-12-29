import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useAgentContext } from '@/features/agent/agent-context';
import {
  cleanupRun,
  cleanupScan,
  errorText,
  formatBytes,
  systemOverview,
  type CleanupGroup,
  type Overview,
  type RunReport,
  type ScanResult,
} from '@/features/system/system-api';
import {
  CpuPanel,
  DiskPanel,
  MemorySummary,
  ProcessTable,
  sys,
  type SortKey,
  type SortState,
} from '@/features/system/SystemInsights';
import { StoragePanel } from '@/features/system/StoragePanel';
import { isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const POLL_MS = 3000;
const cardHead =
  'flex items-start justify-between gap-4 max-[720px]:flex-col [&>button]:flex-none [&>div:first-child]:min-w-0 [&>div:first-child]:flex-[1_1_320px]';

// Chỉ các tab có nguồn số liệu thật. Không có tab Năng lượng/Mạng vì chưa có nguồn đọc đáng tin cậy.
type TabId = 'cpu' | 'memory' | 'disk' | 'veyra';
const TABS: { id: TabId; label: string; icon: 'bolt' | 'monitor' | 'file' }[] = [
  { id: 'cpu', label: 'CPU', icon: 'bolt' },
  { id: 'memory', label: 'Bộ nhớ', icon: 'monitor' },
  { id: 'disk', label: 'Ổ đĩa', icon: 'file' },
  { id: 'veyra', label: 'Veyra AI', icon: 'file' },
];
const TAB_KEY = 'lumina.system.tab';
const HISTORY_POINTS = 60;
const tabBase =
  'box-border inline-flex min-h-[34px] flex-none cursor-pointer items-center gap-1.5 rounded-lg border-0 px-3.5 text-[13px]! leading-none! font-semibold! whitespace-nowrap [&_svg]:flex-none';
const tabIdle =
  ' bg-transparent text-(--muted)! hover:bg-[color-mix(in_srgb,var(--line)_45%,transparent)] hover:text-(--ink)!';
const tabActive =
  ' bg-(--blue-soft) text-(--blue)! shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--blue)_30%,transparent)]';
const badgeTone: Record<string, string> = {
  safe: 'border-[#1a7f4b66] text-[#1a7f4b] dark:text-[#6fd6a0]',
  careful: 'border-[#b25e0066] text-[#b25e00] dark:text-[#ffb454]',
};
const badge = (risk: string) =>
  'rounded-full border px-2 py-0.5 text-[12px] font-semibold ' + (badgeTone[risk] ?? 'border-(--line)');
const checkbox = 'size-4 accent-(--blue)';
const dangerBtn =
  'enabled:border-[#c93b3b]! enabled:bg-[#c93b3b]! enabled:text-white! disabled:cursor-not-allowed disabled:opacity-50';

function readTab(): TabId {
  try {
    const value = localStorage.getItem(TAB_KEY);
    if (value === 'cleanup') return 'disk';
    if (TABS.some((item) => item.id === value)) return value as TabId;
  } catch {
    /* localStorage không dùng được: về mặc định */
  }
  return 'memory';
}

const defaultSort = (tab: TabId): SortState => ({ key: tab === 'cpu' ? 'cpu' : 'memory', dir: 'desc' });

function Tabs({ tab, onChange }: { tab: TabId; onChange: (tabId: TabId) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (event: React.KeyboardEvent, index: number) => {
    const positions: Record<string, number> = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index + TABS.length - 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const next = Object.hasOwn(positions, event.key) ? positions[event.key]! : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = TABS[next];
    if (!target) return;
    onChange(target.id);
    refs.current[target.id]?.focus();
  };
  return (
    <div
      className="mb-1 box-border flex min-h-[42px] max-w-full flex-none gap-0.5 self-start overflow-x-auto overflow-y-hidden rounded-[11px] border border-(--line) bg-(--surface) p-[3px] [scrollbar-width:thin]"
      role="tablist"
      aria-label="Các phần của Máy của tôi"
    >
      {TABS.map((item, index) => (
        <button
          key={item.id}
          ref={(el) => {
            refs.current[item.id] = el;
          }}
          type="button"
          role="tab"
          id={`sys-tab-${item.id}`}
          aria-selected={tab === item.id}
          aria-controls={`sys-panel-${item.id}`}
          tabIndex={tab === item.id ? 0 : -1}
          className={tabBase + (tab === item.id ? tabActive : tabIdle)}
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => onKey(event, index)}
        >
          <Icon name={item.icon} size={16} />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}

function Panel({ id, tab, children }: { id: TabId; tab: TabId; children: React.ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`sys-panel-${id}`}
      aria-labelledby={`sys-tab-${id}`}
      hidden={tab !== id}
      className="flex flex-none flex-col gap-3 [&[hidden]]:hidden"
    >
      {children}
    </div>
  );
}

function GroupRow({
  group,
  selected,
  onToggleGroup,
  onToggleItem,
}: {
  group: CleanupGroup;
  selected: Set<string>;
  onToggleGroup: () => void;
  onToggleItem: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const count = group.items.filter((item) => selected.has(item.id)).length;
  useEffect(() => {
    if (box.current) box.current.indeterminate = count > 0 && count < group.items.length;
  }, [count, group.items.length]);
  const shown = group.items.slice(0, 100);
  return (
    <li className="rounded-xl border border-(--line) px-3.5 py-3">
      {renderGroupSummary(box, group, count, onToggleGroup, open, setOpen)}
      <p className={sys.muted + ' mt-1.5 pl-6.5'}>{group.description}</p>
      {GROUP_WARN[group.id] && group.items.length > 0 ? (
        <p className={sys.warn} role="note">
          ⚠ {GROUP_WARN[group.id]}
        </p>
      ) : null}
      {group.error ? (
        <p className={sys.alert} role="alert">
          {group.error}
        </p>
      ) : null}
      {open ? (
        <ul
          className="m-0 mt-2.5 grid max-h-65 list-none gap-1 overflow-y-auto p-0 pl-6.5 text-[13px]"
          id={`gi-${group.id}`}
        >
          {shown.map((item) => (
            <li key={item.id} className="flex items-center gap-2">
              <input
                className={checkbox}
                type="checkbox"
                id={`i-${item.id}`}
                checked={selected.has(item.id)}
                onChange={() => onToggleItem(item.id)}
              />
              <label
                className="min-w-0 flex-1 cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap"
                htmlFor={`i-${item.id}`}
                title={item.name}
              >
                {item.name}
              </label>
              <span className="whitespace-nowrap text-(--muted) tabular-nums">
                {item.partial ? '≥ ' : ''}
                {formatBytes(item.bytes)} · {item.files.toLocaleString('vi-VN')} tệp
              </span>
            </li>
          ))}
          {group.items.length > shown.length ? (
            <li className={sys.muted + ' flex items-center gap-2'}>
              và {group.items.length - shown.length} mục nhỏ hơn khác (chọn bằng ô của nhóm)
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

/** Cảnh báo bổ sung theo nhóm, hiện trong hộp xác nhận trước khi dọn. */
const GROUP_WARN: Record<string, string> = {
  node_modules:
    'Dự án sẽ không chạy được cho đến khi cài lại gói (npm/pnpm install, cần mạng). Đừng chọn dự án đang làm.',
  docker:
    'Docker xóa hẳn ngay, không có Thùng rác. Volume có thể chứa dữ liệu như CSDL; ảnh đã xóa phải tải lại. Hãy chắc chắn không còn cần.',
  leftovers:
    'Kiểm tra kỹ từng mục: thư mục có thể chứa đăng nhập, cấu hình hoặc dữ liệu game/ứng dụng mà bạn vẫn cần (vd. công cụ dòng lệnh không có biểu tượng .app). Đã chuyển vào Thùng rác thì chưa đổ sẽ còn khôi phục được.',
  agents:
    'Hãy đóng Codex/OpenClaw trước khi dọn; agent đang chạy có thể còn dùng tệp tạm. Lịch sử hội thoại không nằm trong nhóm này.',
  dev: 'Lần cài gói hoặc build tiếp theo sẽ chậm và cần mạng để tải lại.',
  temp: 'Ứng dụng đang chạy có thể còn dùng tệp tạm; hãy đóng ứng dụng trước khi dọn.',
  trash: 'Xóa hẳn mọi thứ đã chọn trong Thùng rác, không thể khôi phục.',
};

function renderGroupSummary(
  box: React.RefObject<HTMLInputElement | null>,
  group: CleanupGroup,
  count: number,
  onToggleGroup: () => void,
  open: boolean,
  setOpen: (expanded: boolean) => void,
) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <input
        className={checkbox}
        ref={box}
        type="checkbox"
        id={`g-${group.id}`}
        checked={group.items.length > 0 && count === group.items.length}
        disabled={group.items.length === 0}
        onChange={onToggleGroup}
        aria-label={`Chọn tất cả: ${group.label}`}
      />
      <label htmlFor={`g-${group.id}`} className="flex flex-[1_1_200px] cursor-pointer items-center gap-2">
        <strong>{group.label}</strong>
        <span className={badge(group.risk)}>
          {group.permanent ? 'Xóa hẳn' : group.risk === 'safe' ? 'An toàn' : 'Cẩn thận'}
        </span>
      </label>
      <span className="text-[13px] text-(--muted) tabular-nums">
        {formatBytes(group.bytes)} · {group.files.toLocaleString('vi-VN')} tệp · {group.items.length} mục
      </span>
      <button
        type="button"
        className={sys.link}
        aria-expanded={open}
        aria-controls={`gi-${group.id}`}
        onClick={() => setOpen(!open)}
        disabled={group.items.length === 0}
      >
        {open ? 'Ẩn' : 'Chi tiết'}
      </button>
    </div>
  );
}

function selectedCleanup(groups: CleanupGroup[], selected: Set<string>) {
  const rows: { group: CleanupGroup; items: CleanupGroup['items'] }[] = [];
  let hasPermanent = false;
  let total = 0;
  for (const group of groups) {
    const items = group.items.filter((item) => selected.has(item.id));
    if (!items.length) continue;
    hasPermanent ||= group.permanent;
    total += items.reduce((sum, item) => sum + item.bytes, 0);
    rows.push({ group, items });
  }
  return { rows, hasPermanent, total };
}

function ConfirmDialog({
  groups,
  selected,
  onCancel,
  onConfirm,
}: {
  groups: CleanupGroup[];
  selected: Set<string>;
  onCancel: () => void;
  onConfirm: (confirmPermanent: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [permanentOk, setPermanentOk] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const { rows, hasPermanent, total } = selectedCleanup(groups, selected);
  return (
    <dialog
      ref={ref}
      className={
        'w-[min(560px,calc(100vw_-_32px))] max-h-[90dvh] overflow-auto rounded-2xl border border-(--line) bg-(--surface) p-5.5 text-(--ink) backdrop:bg-[#0008] ' +
        sys.focus
      }
      aria-labelledby="sys-confirm-title"
      onCancel={onCancel}
      onClose={onCancel}
    >
      <h2 className="m-0 mb-3 text-[18px]" id="sys-confirm-title">
        Xác nhận dọn {formatBytes(total)}
      </h2>
      <ul className="m-0 mb-3 grid list-none gap-2.5 p-0 text-[14px]">
        {rows.map(({ group, items }) => (
          <li key={group.id} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <strong>{group.label}</strong> · {items.length} mục ·{' '}
            {formatBytes(items.reduce((value, item) => value + item.bytes, 0))}
            <span className={badge(group.permanent ? 'careful' : 'safe')}>
              {group.permanent ? 'Xóa hẳn, không khôi phục' : 'Chuyển vào Thùng rác'}
            </span>
            {GROUP_WARN[group.id] ? (
              <p className={sys.warn} role="note">
                ⚠ {GROUP_WARN[group.id]}
              </p>
            ) : null}
            <small className="basis-full [overflow-wrap:anywhere] text-(--muted)">
              {items
                .slice(0, 8)
                .map((item) => item.name)
                .join(', ')}
              {items.length > 8 ? `, … và ${items.length - 8} mục khác` : ''}
            </small>
          </li>
        ))}
      </ul>
      <p className={sys.muted}>
        Mục chuyển vào Thùng rác chỉ giải phóng ổ đĩa sau khi bạn đổ Thùng rác. Mục đang bị khóa hoặc không đủ quyền sẽ
        được bỏ qua và báo lại.
      </p>
      {hasPermanent ? (
        <label className="m-0 mt-3 flex items-start gap-2 text-[14px]">
          <input
            className={checkbox}
            type="checkbox"
            checked={permanentOk}
            onChange={(event) => setPermanentOk(event.target.checked)}
          />{' '}
          Tôi hiểu các mục "Xóa hẳn" (Thùng rác, Docker) sẽ bị xóa ngay và không thể khôi phục.
        </label>
      ) : null}
      <div className="mt-4.5 flex justify-end gap-2.5">
        <button type="button" className={ui.btnSecondary} onClick={onCancel}>
          Hủy
        </button>
        <button
          type="button"
          className={ui.btnPrimary + ' ' + dangerBtn}
          disabled={hasPermanent && !permanentOk}
          onClick={() => onConfirm(hasPermanent && permanentOk)}
        >
          {hasPermanent ? 'Xóa đã chọn' : 'Chuyển vào Thùng rác'}
        </button>
      </div>
    </dialog>
  );
}

const pct = (count?: number | null) => (typeof count === 'number' ? `${count.toFixed(0)}%` : '?');
const procLines = (data: Overview) =>
  data.processes
    .slice(0, 15)
    .map(
      (process) =>
        `- ${process.appName ?? process.name} (PID ${process.pid}): CPU ${process.cpu?.toFixed(1) ?? '?'}%, RAM ${formatBytes(process.memory)}`,
    )
    .join('\n');
const diskLines = (data: Overview) =>
  data.disks
    .map((data) => `- ${data.name} (${data.mount}): trống ${formatBytes(data.available)} / ${formatBytes(data.total)}`)
    .join('\n');

/** Tóm tắt số liệu máy để Agent quét; chỉ gửi khi người dùng bấm gửi trong khung Agent. */
function systemSummary(tab: TabId, data: Overview | null): string {
  if (!data) return 'Chưa đọc được số liệu máy.';
  const head = `Hệ điều hành: ${data.os}. CPU ${data.cpuCores} lõi, đang bận ${pct(data.cpuUsage)}. RAM dùng ${formatBytes(data.ram.used)}/${formatBytes(data.ram.total)}, swap ${formatBytes(data.ram.swapUsed)}. Áp lực bộ nhớ: ${data.pressure?.level ?? 'không rõ'}. Tổng ${data.processCount} tiến trình.`;
  if (tab === 'disk') return `${head}\nỔ đĩa:\n${diskLines(data)}`;
  const by = tab === 'cpu' ? 'CPU' : 'bộ nhớ';
  return `${head}\nTiến trình đứng đầu theo ${by}:\n${procLines(data)}`;
}

function Cleanup({ supported, active, diskText }: { supported: boolean; active: boolean; diskText: string }) {
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState<'scan' | 'run' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [report, setReport] = useState<RunReport | null>(null);
  const alive = useRef(true);
  useAgentContext({
    id: 'system:disk',
    title: 'Máy của tôi · Ổ đĩa & dọn rác',
    scope: 'system',
    priority: active ? 2 : -1,
    quickPrompts: ['AI quét ổ đĩa và dọn rác', 'Mục nào dọn an toàn?'],
    summary: () =>
      `${diskText}\nKết quả quét dọn rác (chỉ đọc, chưa dọn gì):\n${scan ? scan.groups.map((group) => `- ${group.label} [${group.risk === 'safe' ? 'an toàn' : 'cần cân nhắc'}${group.permanent ? ', xóa hẳn' : ''}]: ${formatBytes(group.bytes)}, ${group.files} tệp`).join('\n') : '(chưa bấm Quét)'}`,
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const doScan = useCallback(async () => {
    setBusy('scan');
    setError(null);
    try {
      const result = await cleanupScan();
      if (!alive.current) return;
      setScan(result);
      setSelected(new Set());
    } catch (error) {
      if (alive.current) setError(errorText(error));
    } finally {
      if (alive.current) setBusy(null);
    }
  }, []);

  const toggleItem = (id: string) =>
    setSelected((prev) => {
      const names = new Set(prev);
      if (names.has(id)) names.delete(id);
      else names.add(id);
      return names;
    });
  const toggleGroup = (group: CleanupGroup) =>
    setSelected((prev) => {
      const names = new Set(prev);
      const all = group.items.every((item) => prev.has(item.id));
      group.items.forEach((item) => (all ? names.delete(item.id) : names.add(item.id)));
      return names;
    });
  const chosen = useMemo(
    () => scan?.groups.flatMap((group) => group.items).filter((item) => selected.has(item.id)) ?? [],
    [scan, selected],
  );
  const chosenBytes = chosen.reduce((seconds, item) => seconds + item.bytes, 0);

  const run = async (confirmPermanent: boolean) => {
    if (!scan) return;
    setConfirm(false);
    setBusy('run');
    setError(null);
    setReport(null);
    try {
      const result = await cleanupRun(scan.scanId, [...selected], confirmPermanent);
      if (!alive.current) return;
      setReport(result);
      const fresh = await cleanupScan();
      if (!alive.current) return;
      setScan(fresh);
      setSelected(new Set());
    } catch (error) {
      if (alive.current) setError(errorText(error));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  function renderCleanupHeader() {
    return (
      <div className={cardHead}>
        <div>
          <h2 className={sys.cardH2} id="sys-clean">
            Dọn rác
          </h2>
          <p className={sys.muted}>
            Quét chỉ đọc các vị trí cố định: bộ nhớ đệm, nhật ký, thư mục tạm, Thùng rác, Docker (ảnh, container, build
            cache, volume không dùng) và bộ nhớ đệm của Lumina Veyra. Không đụng Documents, Desktop, Downloads, Pictures
            hay khóa bảo mật. Không tự động dọn.
          </p>
        </div>
        <button
          type="button"
          className={ui.btnPrimary}
          onClick={() => void doScan()}
          disabled={!supported || busy !== null}
        >
          {busy === 'scan' ? 'Đang quét…' : scan ? 'Quét lại' : 'Quét'}
        </button>
      </div>
    );
  }

  function renderCleanupSelection() {
    return (
      <>
        {scan ? (
          <>
            <ul className="m-0 mt-3.5 grid list-none gap-2.5 p-0">
              {scan.groups.map((group) => (
                <GroupRow
                  key={group.id}
                  group={group}
                  selected={selected}
                  onToggleGroup={() => toggleGroup(group)}
                  onToggleItem={toggleItem}
                />
              ))}
            </ul>
            <div className="mt-3.5 flex items-center justify-between gap-3 text-[14px]">
              <span aria-live="polite">
                Đã chọn {chosen.length} mục · {formatBytes(chosenBytes)}
              </span>
              <button
                type="button"
                className={ui.btnPrimary + ' gap-1.5! ' + dangerBtn}
                disabled={chosen.length === 0 || busy !== null}
                onClick={() => setConfirm(true)}
              >
                <Icon name="trash" size={16} /> Dọn đã chọn
              </button>
            </div>
          </>
        ) : null}
        {confirm && scan ? (
          <ConfirmDialog
            groups={scan.groups}
            selected={selected}
            onCancel={() => setConfirm(false)}
            onConfirm={(flag) => void run(flag)}
          />
        ) : null}
      </>
    );
  }

  return (
    <section className={sys.card} aria-labelledby="sys-clean">
      {renderCleanupHeader()}
      {!supported ? <p className={sys.muted}>Dọn rác chưa hỗ trợ trên hệ điều hành này (hiện chỉ macOS).</p> : null}
      {error ? (
        <p className={sys.alert} role="alert">
          {error}
        </p>
      ) : null}
      {renderCleanupStatus(busy)}
      {report ? renderCleanupResults(report) : null}
      {renderCleanupSelection()}
    </section>
  );
}

function renderCleanupResults(report: RunReport) {
  return (
    <div
      className={
        'mt-3 rounded-[10px] border px-3 py-2.5 text-[13px] leading-normal [&_p]:mt-2 [&_p]:mb-1 [&_ul]:m-0 [&_ul]:pl-4.5 ' +
        (report.failed.length ? 'border-[#d99100]' : 'border-(--line)')
      }
      role="status"
    >
      <strong>Đã dọn {report.done.length} mục.</strong>{' '}
      {report.movedToTrashBytes
        ? `${formatBytes(report.movedToTrashBytes)} đã chuyển vào Thùng rác (cần đổ Thùng rác để giải phóng ổ đĩa). `
        : ''}
      {report.deletedBytes ? `${formatBytes(report.deletedBytes)} đã xóa hẳn. ` : ''}
      Dung lượng theo ước tính của lần quét.
      {report.failed.length ? (
        <>
          <p>
            <strong>{report.failed.length} mục không dọn được:</strong>
          </p>
          <ul>
            {report.failed.map((file) => (
              <li key={file.id}>
                <b>{file.name}</b>: {file.error}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function renderCleanupStatus(busy: string | null) {
  return (
    <div aria-live="polite" className="mt-2 empty:hidden">
      {busy === 'scan' ? (
        <p className={sys.muted} role="status">
          Đang quét, có thể mất vài chục giây…
        </p>
      ) : null}
      {busy === 'run' ? (
        <p className={sys.muted} role="status">
          Đang dọn, vui lòng không đóng ứng dụng…
        </p>
      ) : null}
    </div>
  );
}

/** Trang "Máy của tôi": số liệu máy cập nhật mỗi 3 giây khi trang mở và tab đang hiện; dừng khi rời trang. */
export function SystemPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const desktop = isTauri();
  const [tab, setTabState] = useState<TabId>(readTab);
  const [sort, setSort] = useState<SortState>(() => defaultSort(readTab()));
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<number[]>([]);
  const setTab = useCallback((tabId: TabId) => {
    setTabState(tabId);
    setSort(defaultSort(tabId));
    try {
      localStorage.setItem(TAB_KEY, tabId);
    } catch {
      /* không lưu được thì chỉ giữ trong phiên */
    }
  }, []);
  const onSort = useCallback(
    (key: SortKey) =>
      setSort((sortState) =>
        sortState.key === key
          ? { key, dir: sortState.dir === 'asc' ? 'desc' : 'asc' }
          : { key, dir: key === 'name' || key === 'user' ? 'asc' : 'desc' },
      ),
    [],
  );

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);

  const backendSort = sort.key === 'cpu' ? 'cpu' : 'memory';
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    let inFlight = false;
    const tick = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const next = await systemOverview(backendSort, query);
        if (stopped) return;
        setData(next);
        setError(null);
        const position = next.pressure?.percent;
        if (typeof position === 'number') setHistory((values) => [...values, position].slice(-HISTORY_POINTS));
      } catch (error) {
        if (!stopped) setError(errorText(error));
      } finally {
        inFlight = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [desktop, backendSort, query]);

  useAgentContext({
    id: `system:${tab}`,
    title: `Máy của tôi · ${TABS.find((item) => item.id === tab)?.label ?? ''}`,
    scope: 'system',
    priority: tab === 'disk' ? -1 : 2,
    quickPrompts:
      tab === 'cpu'
        ? ['AI quét CPU: tiến trình nào ngốn nhất?', 'Máy có đang quá tải không?']
        : ['AI quét bộ nhớ: tiến trình nào ngốn nhất?', 'Có nên đóng ứng dụng nào không?'],
    summary: () => systemSummary(tab, data),
  });

  const loading =
    data || error ? null : (
      <p className={sys.muted} role="status">
        Đang đọc thông tin máy…
      </p>
    );
  const processes = data ? (
    <section className={sys.card} aria-labelledby="sys-proc">
      <div className={cardHead}>
        <div>
          <h2 className={sys.cardH2} id="sys-proc">
            Tiến trình
          </h2>
          <p className={sys.muted}>
            Chỉ xem, không kết thúc tiến trình thay bạn. Hiện tối đa 60 tiến trình đầu bảng; bấm tiêu đề cột để đổi thứ
            tự.
          </p>
        </div>
        <input
          type="search"
          className="box-border w-[220px] max-w-full flex-none self-start rounded-[9px] border border-(--line) bg-(--surface) px-2.5 py-[7px] text-[13px]! text-(--ink) focus-visible:border-(--blue)"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          maxLength={64}
          placeholder="Tìm tiến trình"
          aria-label="Tìm tiến trình theo tên"
        />
      </div>
      <ProcessTable data={data} sort={sort} onSort={onSort} />
    </section>
  ) : null;

  function renderSystemTabs() {
    return !desktop ? (
      <p className={sys.alert} role="alert">
        Công cụ này chỉ chạy trong ứng dụng desktop, không dùng được trên trình duyệt.
      </p>
    ) : (
      <>
        <Tabs tab={tab} onChange={setTab} />
        {error ? (
          <p className={sys.alert} role="alert">
            {error}
          </p>
        ) : null}
        {renderCpuPanel(tab, data, loading, processes)}
        {renderMemoryPanel(tab, data, history, loading, processes)}
        <Panel id="veyra" tab={tab}>
          <StoragePanel active={tab === 'veyra'} />
        </Panel>
        <Panel id="disk" tab={tab}>
          {data ? (
            <DiskPanel
              data={data}
              onOpenCleanup={() =>
                document.getElementById('sys-clean')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            />
          ) : (
            loading
          )}
          <Cleanup
            supported={data?.cleanupSupported ?? false}
            active={tab === 'disk'}
            diskText={systemSummary('disk', data)}
          />
        </Panel>
      </>
    );
  }

  return (
    <main
      className={
        'mx-auto box-border flex h-screen max-w-[1200px] flex-col gap-4 overflow-y-auto px-10 pt-8 pb-12 text-(--ink) max-[720px]:px-4 max-[720px]:pt-5 max-[720px]:pb-8 ' +
        sys.focus
      }
    >
      <header className="flex-none">
        <h1 className="m-0 mb-1.5 text-[24px] text-(--ink)">Máy của tôi</h1>
        <p className={sys.muted}>
          Số liệu đọc trực tiếp từ hệ điều hành trên máy này, cập nhật mỗi 3 giây khi trang đang mở. Không lưu và không
          gửi đi đâu.
        </p>
      </header>
      {renderSystemTabs()}
    </main>
  );
}

function renderMemoryPanel(
  tab: TabId,
  data: Overview | null,
  history: number[],
  loading: React.ReactNode,
  processes: React.ReactNode,
) {
  return (
    <Panel id="memory" tab={tab}>
      {data ? <MemorySummary data={data} history={history} /> : loading}
      {tab === 'memory' ? processes : null}
    </Panel>
  );
}

function renderCpuPanel(tab: TabId, data: Overview | null, loading: React.ReactNode, processes: React.ReactNode) {
  return (
    <Panel id="cpu" tab={tab}>
      {data ? <CpuPanel data={data} /> : loading}
      {tab === 'cpu' ? processes : null}
    </Panel>
  );
}
