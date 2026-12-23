import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useAgentContext } from "@/features/agent/agent-context";
import {
  cleanupRun, cleanupScan, errorText, formatBytes, systemOverview,
  type CleanupGroup, type RunReport, type ScanResult, type Overview,
} from "@/features/system/system-api";
import { CpuPanel, DiskPanel, MemorySummary, ProcessTable, type SortKey, type SortState } from "@/features/system/SystemInsights";
import "@/features/system/system.css";

const POLL_MS = 3000;

// Chỉ các tab có nguồn số liệu thật. Không có tab Năng lượng/Mạng vì chưa có nguồn đọc đáng tin cậy.
type TabId = "cpu" | "memory" | "disk";
const TABS: { id: TabId; label: string; icon: "bolt" | "monitor" | "file" }[] = [
  { id: "cpu", label: "CPU", icon: "bolt" },
  { id: "memory", label: "Bộ nhớ", icon: "monitor" },
  { id: "disk", label: "Ổ đĩa", icon: "file" },
];
const TAB_KEY = "lumina.system.tab";
const HISTORY_POINTS = 60;

function readTab(): TabId {
  try { const v = localStorage.getItem(TAB_KEY); if (v === "cleanup") return "disk"; if (TABS.some((t) => t.id === v)) return v as TabId; } catch { /* localStorage không dùng được: về mặc định */ }
  return "memory";
}

const defaultSort = (tab: TabId): SortState => ({ key: tab === "cpu" ? "cpu" : "memory", dir: "desc" });

function Tabs({ tab, onChange }: { tab: TabId; onChange: (t: TabId) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const target = TABS[next];
    if (!target) return;
    onChange(target.id);
    refs.current[target.id]?.focus();
  };
  return (
    <div className="sys-tabs" role="tablist" aria-label="Các phần của Máy của tôi">
      {TABS.map((t, i) => (
        <button key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" id={`sys-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`sys-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} className={"sys-tab" + (tab === t.id ? " active" : "")} onClick={() => onChange(t.id)} onKeyDown={(e) => onKey(e, i)}>
          <Icon name={t.icon} size={16} /><span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

function Panel({ id, tab, children }: { id: TabId; tab: TabId; children: React.ReactNode }) {
  return <div role="tabpanel" id={`sys-panel-${id}`} aria-labelledby={`sys-tab-${id}`} hidden={tab !== id} className="sys-panel">{children}</div>;
}

function GroupRow({ group, selected, onToggleGroup, onToggleItem }: { group: CleanupGroup; selected: Set<string>; onToggleGroup: () => void; onToggleItem: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const count = group.items.filter((i) => selected.has(i.id)).length;
  useEffect(() => { if (box.current) box.current.indeterminate = count > 0 && count < group.items.length; }, [count, group.items.length]);
  const shown = group.items.slice(0, 100);
  return (
    <li className="sys-group">
      <div className="sys-group-head">
        <input ref={box} type="checkbox" id={`g-${group.id}`} checked={group.items.length > 0 && count === group.items.length} disabled={group.items.length === 0} onChange={onToggleGroup} aria-label={`Chọn tất cả: ${group.label}`} />
        <label htmlFor={`g-${group.id}`} className="sys-group-title">
          <strong>{group.label}</strong>
          <span className={"sys-badge " + group.risk}>{group.permanent ? "Xóa hẳn" : group.risk === "safe" ? "An toàn" : "Cẩn thận"}</span>
        </label>
        <span className="sys-group-size">{formatBytes(group.bytes)} · {group.files.toLocaleString("vi-VN")} tệp · {group.items.length} mục</span>
        <button type="button" className="sys-link" aria-expanded={open} aria-controls={`gi-${group.id}`} onClick={() => setOpen(!open)} disabled={group.items.length === 0}>{open ? "Ẩn" : "Chi tiết"}</button>
      </div>
      <p className="sys-muted sys-group-desc">{group.description}</p>
      {GROUP_WARN[group.id] && group.items.length > 0 ? <p className="sys-warn" role="note">⚠ {GROUP_WARN[group.id]}</p> : null}
      {group.error ? <p className="sys-alert" role="alert">{group.error}</p> : null}
      {open ? (
        <ul className="sys-items" id={`gi-${group.id}`}>
          {shown.map((i) => (
            <li key={i.id}>
              <input type="checkbox" id={`i-${i.id}`} checked={selected.has(i.id)} onChange={() => onToggleItem(i.id)} />
              <label htmlFor={`i-${i.id}`} title={i.name}>{i.name}</label>
              <span>{i.partial ? "≥ " : ""}{formatBytes(i.bytes)} · {i.files.toLocaleString("vi-VN")} tệp</span>
            </li>
          ))}
          {group.items.length > shown.length ? <li className="sys-muted">và {group.items.length - shown.length} mục nhỏ hơn khác (chọn bằng ô của nhóm)</li> : null}
        </ul>
      ) : null}
    </li>
  );
}

/** Cảnh báo bổ sung theo nhóm, hiện trong hộp xác nhận trước khi dọn. */
const GROUP_WARN: Record<string, string> = {
  node_modules: "Dự án sẽ không chạy được cho đến khi cài lại gói (npm/pnpm install, cần mạng). Đừng chọn dự án đang làm.",
  docker: "Docker xóa hẳn ngay, không có Thùng rác. Volume có thể chứa dữ liệu như CSDL; ảnh đã xóa phải tải lại. Hãy chắc chắn không còn cần.",
  leftovers: "Kiểm tra kỹ từng mục: thư mục có thể chứa đăng nhập, cấu hình hoặc dữ liệu game/ứng dụng mà bạn vẫn cần (vd. công cụ dòng lệnh không có biểu tượng .app). Đã chuyển vào Thùng rác thì chưa đổ sẽ còn khôi phục được.",
  agents: "Hãy đóng Codex/OpenClaw trước khi dọn; agent đang chạy có thể còn dùng tệp tạm. Lịch sử hội thoại không nằm trong nhóm này.",
  dev: "Lần cài gói hoặc build tiếp theo sẽ chậm và cần mạng để tải lại.",
  temp: "Ứng dụng đang chạy có thể còn dùng tệp tạm; hãy đóng ứng dụng trước khi dọn.",
  trash: "Xóa hẳn mọi thứ đã chọn trong Thùng rác, không thể khôi phục.",
};

function ConfirmDialog({ groups, selected, onCancel, onConfirm }: { groups: CleanupGroup[]; selected: Set<string>; onCancel: () => void; onConfirm: (confirmPermanent: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [permanentOk, setPermanentOk] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const rows = groups.map((g) => ({ g, items: g.items.filter((i) => selected.has(i.id)) })).filter((r) => r.items.length > 0);
  const hasPermanent = rows.some((r) => r.g.permanent);
  const total = rows.reduce((s, r) => s + r.items.reduce((a, i) => a + i.bytes, 0), 0);
  return (
    <dialog ref={ref} className="sys-dialog" aria-labelledby="sys-confirm-title" onCancel={onCancel} onClose={onCancel}>
      <h2 id="sys-confirm-title">Xác nhận dọn {formatBytes(total)}</h2>
      <ul className="sys-confirm-list">
        {rows.map(({ g, items }) => (
          <li key={g.id}>
            <strong>{g.label}</strong> · {items.length} mục · {formatBytes(items.reduce((a, i) => a + i.bytes, 0))}
            <span className={"sys-badge " + (g.permanent ? "careful" : "safe")}>{g.permanent ? "Xóa hẳn, không khôi phục" : "Chuyển vào Thùng rác"}</span>
            {GROUP_WARN[g.id] ? <p className="sys-warn" role="note">⚠ {GROUP_WARN[g.id]}</p> : null}
            <small>{items.slice(0, 8).map((i) => i.name).join(", ")}{items.length > 8 ? `, … và ${items.length - 8} mục khác` : ""}</small>
          </li>
        ))}
      </ul>
      <p className="sys-muted">Mục chuyển vào Thùng rác chỉ giải phóng ổ đĩa sau khi bạn đổ Thùng rác. Mục đang bị khóa hoặc không đủ quyền sẽ được bỏ qua và báo lại.</p>
      {hasPermanent ? (
        <label className="sys-check"><input type="checkbox" checked={permanentOk} onChange={(e) => setPermanentOk(e.target.checked)} /> Tôi hiểu các mục "Xóa hẳn" (Thùng rác, Docker) sẽ bị xóa ngay và không thể khôi phục.</label>
      ) : null}
      <div className="sys-actions">
        <button type="button" className="chat-secondary-button" onClick={onCancel}>Hủy</button>
        <button type="button" className="button button-primary sys-danger" disabled={hasPermanent && !permanentOk} onClick={() => onConfirm(hasPermanent && permanentOk)}>
          {hasPermanent ? "Xóa đã chọn" : "Chuyển vào Thùng rác"}
        </button>
      </div>
    </dialog>
  );
}

const pct = (n: number | null | undefined) => (typeof n === "number" ? `${n.toFixed(0)}%` : "?");
const procLines = (data: Overview) => data.processes.slice(0, 15).map((p) => `- ${p.appName ?? p.name} (PID ${p.pid}): CPU ${p.cpu?.toFixed(1) ?? "?"}%, RAM ${formatBytes(p.memory)}`).join("\n");
const diskLines = (data: Overview) => data.disks.map((d) => `- ${d.name} (${d.mount}): trống ${formatBytes(d.available)} / ${formatBytes(d.total)}`).join("\n");

/** Tóm tắt số liệu máy để Agent quét; chỉ gửi khi người dùng bấm gửi trong khung Agent. */
function systemSummary(tab: TabId, data: Overview | null): string {
  if (!data) return "Chưa đọc được số liệu máy.";
  const head = `Hệ điều hành: ${data.os}. CPU ${data.cpuCores} lõi, đang bận ${pct(data.cpuUsage)}. RAM dùng ${formatBytes(data.ram.used)}/${formatBytes(data.ram.total)}, swap ${formatBytes(data.ram.swapUsed)}. Áp lực bộ nhớ: ${data.pressure?.level ?? "không rõ"}. Tổng ${data.processCount} tiến trình.`;
  if (tab === "disk") return `${head}\nỔ đĩa:\n${diskLines(data)}`;
  const by = tab === "cpu" ? "CPU" : "bộ nhớ";
  return `${head}\nTiến trình đứng đầu theo ${by}:\n${procLines(data)}`;
}

function Cleanup({ supported, active, diskText }: { supported: boolean; active: boolean; diskText: string }) {
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState<"scan" | "run" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [report, setReport] = useState<RunReport | null>(null);
  const alive = useRef(true);
  useAgentContext({
    id: "system:disk", title: "Máy của tôi · Ổ đĩa & dọn rác", scope: "system", priority: active ? 2 : -1,
    quickPrompts: ["AI quét ổ đĩa và dọn rác", "Mục nào dọn an toàn?"],
    summary: () => `${diskText}\nKết quả quét dọn rác (chỉ đọc, chưa dọn gì):\n${scan ? scan.groups.map((g) => `- ${g.label} [${g.risk === "safe" ? "an toàn" : "cần cân nhắc"}${g.permanent ? ", xóa hẳn" : ""}]: ${formatBytes(g.bytes)}, ${g.files} tệp`).join("\n") : "(chưa bấm Quét)"}`,
  });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const doScan = useCallback(async () => {
    setBusy("scan"); setError(null);
    try {
      const result = await cleanupScan();
      if (!alive.current) return;
      setScan(result); setSelected(new Set());
    } catch (e) { if (alive.current) setError(errorText(e)); }
    finally { if (alive.current) setBusy(null); }
  }, []);

  const toggleItem = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (g: CleanupGroup) => setSelected((prev) => {
    const n = new Set(prev);
    const all = g.items.every((i) => prev.has(i.id));
    g.items.forEach((i) => (all ? n.delete(i.id) : n.add(i.id)));
    return n;
  });
  const chosen = useMemo(() => scan?.groups.flatMap((g) => g.items).filter((i) => selected.has(i.id)) ?? [], [scan, selected]);
  const chosenBytes = chosen.reduce((s, i) => s + i.bytes, 0);

  const run = async (confirmPermanent: boolean) => {
    if (!scan) return;
    setConfirm(false); setBusy("run"); setError(null); setReport(null);
    try {
      const result = await cleanupRun(scan.scanId, [...selected], confirmPermanent);
      if (!alive.current) return;
      setReport(result);
      const fresh = await cleanupScan();
      if (!alive.current) return;
      setScan(fresh); setSelected(new Set());
    } catch (e) { if (alive.current) setError(errorText(e)); }
    finally { if (alive.current) setBusy(null); }
  };

  return (
    <section className="sys-card" aria-labelledby="sys-clean">
      <div className="sys-card-head">
        <div>
          <h2 id="sys-clean">Dọn rác</h2>
          <p className="sys-muted">Quét chỉ đọc các vị trí cố định: bộ nhớ đệm, nhật ký, thư mục tạm, Thùng rác, Docker (ảnh, container, build cache, volume không dùng) và bộ nhớ đệm của Lumina Veyra. Không đụng Documents, Desktop, Downloads, Pictures hay khóa bảo mật. Không tự động dọn.</p>
        </div>
        <button type="button" className="button button-primary" onClick={() => void doScan()} disabled={!supported || busy !== null}>{busy === "scan" ? "Đang quét…" : scan ? "Quét lại" : "Quét"}</button>
      </div>
      {!supported ? <p className="sys-muted">Dọn rác chưa hỗ trợ trên hệ điều hành này (hiện chỉ macOS).</p> : null}
      {error ? <p className="sys-alert" role="alert">{error}</p> : null}
      <div aria-live="polite" className="sys-status">
        {busy === "scan" ? <p className="sys-muted" role="status">Đang quét, có thể mất vài chục giây…</p> : null}
        {busy === "run" ? <p className="sys-muted" role="status">Đang dọn, vui lòng không đóng ứng dụng…</p> : null}
      </div>
      {report ? (
        <div className={"sys-result" + (report.failed.length ? " has-fail" : "")} role="status">
          <strong>Đã dọn {report.done.length} mục.</strong>{" "}
          {report.movedToTrashBytes ? `${formatBytes(report.movedToTrashBytes)} đã chuyển vào Thùng rác (cần đổ Thùng rác để giải phóng ổ đĩa). ` : ""}
          {report.deletedBytes ? `${formatBytes(report.deletedBytes)} đã xóa hẳn. ` : ""}
          Dung lượng theo ước tính của lần quét.
          {report.failed.length ? (
            <>
              <p><strong>{report.failed.length} mục không dọn được:</strong></p>
              <ul>{report.failed.map((f) => <li key={f.id}><b>{f.name}</b>: {f.error}</li>)}</ul>
            </>
          ) : null}
        </div>
      ) : null}
      {scan ? (
        <>
          <ul className="sys-groups">
            {scan.groups.map((g) => <GroupRow key={g.id} group={g} selected={selected} onToggleGroup={() => toggleGroup(g)} onToggleItem={toggleItem} />)}
          </ul>
          <div className="sys-footer">
            <span aria-live="polite">Đã chọn {chosen.length} mục · {formatBytes(chosenBytes)}</span>
            <button type="button" className="button button-primary sys-danger" disabled={chosen.length === 0 || busy !== null} onClick={() => setConfirm(true)}><Icon name="trash" size={16} /> Dọn đã chọn</button>
          </div>
        </>
      ) : null}
      {confirm && scan ? <ConfirmDialog groups={scan.groups} selected={selected} onCancel={() => setConfirm(false)} onConfirm={(p) => void run(p)} /> : null}
    </section>
  );
}

/** Trang "Máy của tôi": số liệu máy cập nhật mỗi 3 giây khi trang mở và tab đang hiện; dừng khi rời trang. */
export function SystemPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const desktop = isTauri();
  const [tab, setTabState] = useState<TabId>(readTab);
  const [sort, setSort] = useState<SortState>(() => defaultSort(readTab()));
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<number[]>([]);
  const setTab = useCallback((t: TabId) => {
    setTabState(t);
    setSort(defaultSort(t));
    try { localStorage.setItem(TAB_KEY, t); } catch { /* không lưu được thì chỉ giữ trong phiên */ }
  }, []);
  const onSort = useCallback((key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" || key === "user" ? "asc" : "desc" })), []);

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);

  const backendSort = sort.key === "cpu" ? "cpu" : "memory";
  useEffect(() => {
    if (!desktop) return;
    let stopped = false; let inFlight = false;
    const tick = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const next = await systemOverview(backendSort, query);
        if (stopped) return;
        setData(next); setError(null);
        const p = next.pressure?.percent;
        if (typeof p === "number") setHistory((h) => [...h, p].slice(-HISTORY_POINTS));
      }
      catch (e) { if (!stopped) setError(errorText(e)); }
      finally { inFlight = false; }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    const onVisible = () => { if (!document.hidden) void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [desktop, backendSort, query]);

  useAgentContext({
    id: `system:${tab}`, title: `Máy của tôi · ${TABS.find((t) => t.id === tab)?.label ?? ""}`, scope: "system", priority: tab === "disk" ? -1 : 2,
    quickPrompts: tab === "cpu" ? ["AI quét CPU: tiến trình nào ngốn nhất?", "Máy có đang quá tải không?"] : ["AI quét bộ nhớ: tiến trình nào ngốn nhất?", "Có nên đóng ứng dụng nào không?"],
    summary: () => systemSummary(tab, data),
  });

  const loading = data ? null : error ? null : <p className="sys-muted" role="status">Đang đọc thông tin máy…</p>;
  const processes = data ? (
    <section className="sys-card" aria-labelledby="sys-proc">
      <div className="sys-card-head">
        <div>
          <h2 id="sys-proc">Tiến trình</h2>
          <p className="sys-muted">Chỉ xem, không kết thúc tiến trình thay bạn. Hiện tối đa 60 tiến trình đầu bảng; bấm tiêu đề cột để đổi thứ tự.</p>
        </div>
        <input type="search" className="sys-search" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={64} placeholder="Tìm tiến trình" aria-label="Tìm tiến trình theo tên" />
      </div>
      <ProcessTable data={data} sort={sort} onSort={onSort} />
    </section>
  ) : null;

  return (
    <main className="sys-page">
      <header className="sys-header">
        <h1>Máy của tôi</h1>
        <p className="sys-muted">Số liệu đọc trực tiếp từ hệ điều hành trên máy này, cập nhật mỗi 3 giây khi trang đang mở. Không lưu và không gửi đi đâu.</p>
      </header>
      {!desktop ? <p className="sys-alert" role="alert">Công cụ này chỉ chạy trong ứng dụng desktop, không dùng được trên trình duyệt.</p> : (
        <>
          <Tabs tab={tab} onChange={setTab} />
          {error ? <p className="sys-alert" role="alert">{error}</p> : null}
          <Panel id="cpu" tab={tab}>
            {data ? <CpuPanel data={data} /> : loading}
            {tab === "cpu" ? processes : null}
          </Panel>
          <Panel id="memory" tab={tab}>
            {data ? <MemorySummary data={data} history={history} /> : loading}
            {tab === "memory" ? processes : null}
          </Panel>
          <Panel id="disk" tab={tab}>
            {data ? <DiskPanel data={data} onOpenCleanup={() => document.getElementById("sys-clean")?.scrollIntoView({ behavior: "smooth", block: "start" })} /> : loading}
            <Cleanup supported={data?.cleanupSupported ?? false} active={tab === "disk"} diskText={systemSummary("disk", data)} />
          </Panel>
        </>
      )}
    </main>
  );
}
