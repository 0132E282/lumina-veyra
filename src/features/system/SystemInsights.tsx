import { useEffect, useState, type ReactNode } from "react";
import { appIcon, formatBytes, type Overview, type Proc } from "@/features/system/system-api";

export type Level = "ok" | "warn" | "danger";

const pctOf = (value: number, max: number) => (max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0);

/** Ngưỡng theo mức dùng: RAM/CPU hơi cao từ 75%/70%, rất cao từ 90%. Ổ đĩa: đầy dần từ 80%, gần hết từ 90%. */
export function levelFor(kind: "ram" | "cpu" | "disk", pct: number): { level: Level; label: string } {
  const [warn, danger] = kind === "cpu" ? [70, 90] : kind === "ram" ? [75, 90] : [80, 90];
  if (pct >= danger) return { level: "danger", label: kind === "disk" ? "Gần đầy" : "Rất cao" };
  if (pct >= warn) return { level: "warn", label: kind === "disk" ? "Đang đầy dần" : "Hơi cao" };
  return { level: "ok", label: "Bình thường" };
}

/** Thuật ngữ có giải thích: rê chuột hoặc focus bằng bàn phím để đọc (title + aria-label). */
export function Term({ children, hint }: { children: ReactNode; hint: string }) {
  return <span className="sys-term" tabIndex={0} title={hint} aria-label={`${typeof children === "string" ? children : ""}: ${hint}`}>{children}</span>;
}

export function StatusPill({ level, label }: { level: Level; label: string }) {
  return <span className={"sys-pill " + level}>{label}</span>;
}

/** Vòng tròn tiến độ: số % ở giữa, màu theo mức. */
export function Gauge({ pct, level, label, caption }: { pct: number | null; level: Level; label: string; caption?: string }) {
  const r = 38; const c = 2 * Math.PI * r;
  const shown = pct ?? 0;
  return (
    <div className="sys-gauge" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-valuetext={pct === null ? "Đang đo" : `${pct}%`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="sys-gauge-track" cx="50" cy="50" r={r} />
        <circle className={"sys-gauge-fill " + level} cx="50" cy="50" r={r} strokeDasharray={`${(c * shown) / 100} ${c}`} transform="rotate(-90 50 50)" />
      </svg>
      <span className="sys-gauge-text"><b>{pct === null ? "…" : pct + "%"}</b>{caption ? <small>{caption}</small> : null}</span>
    </div>
  );
}

/** Thanh phân đoạn 10 ô cho ổ đĩa. */
function Segments({ pct, level, label }: { pct: number; level: Level; label: string }) {
  const lit = Math.round(pct / 10);
  return (
    <div className="sys-segs" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}%`}>
      {Array.from({ length: 10 }, (_, i) => <span key={i} className={i < lit ? "on " + level : ""} />)}
    </div>
  );
}

function pctText(n: number) { return n > 0 && n < 1 ? "<1%" : Math.round(n) + "%"; }

export function CpuPanel({ data }: { data: Overview }) {
  const cpuPct = data.cpuUsage === null ? null : Math.min(100, Math.round(data.cpuUsage));
  const lv = levelFor("cpu", cpuPct ?? 0);
  const t = data.cpuTimes;
  return (
    <section className="sys-card" aria-labelledby="sys-cpu">
      <div className="sys-card-title"><h2 id="sys-cpu">CPU</h2>{cpuPct === null ? null : <StatusPill {...lv} />}</div>
      <div className="sys-gauge-row">
        <Gauge pct={cpuPct} level={lv.level} label="CPU đang dùng" />
        <p className="sys-plain">{cpuPct === null ? "Đang đo lần đầu, vài giây nữa sẽ có số." : <>Đang bận <b>{cpuPct}%</b> công suất, tính trung bình trên <b>{data.cpuCores}</b> <Term hint="Lõi là đơn vị xử lý của CPU. Nhiều lõi giúp làm được nhiều việc cùng lúc.">lõi</Term>. {lv.level === "ok" ? "Máy đang rảnh tay." : lv.level === "warn" ? "Máy khá bận, có thể hơi chậm." : "Máy đang rất bận, hãy xem tiến trình nào tốn CPU nhất bên dưới."}</>}</p>
      </div>
      <dl className="sys-facts">
        <div><dt><Term hint="Phần CPU do ứng dụng của bạn dùng.">Người dùng</Term></dt><dd>{t ? pctText(t.user) : "Đang đo"}</dd></div>
        <div><dt><Term hint="Phần CPU do hệ điều hành dùng để chạy máy.">Hệ thống</Term></dt><dd>{t ? pctText(t.system) : "Đang đo"}</dd></div>
        <div><dt><Term hint="Phần CPU đang rảnh.">Rảnh</Term></dt><dd>{t ? pctText(t.idle) : "Đang đo"}</dd></div>
        <div><dt>Số tiến trình</dt><dd>{data.processCount.toLocaleString("vi-VN")}</dd></div>
        <div><dt>Hệ điều hành</dt><dd>{data.os || "Không rõ"}</dd></div>
      </dl>
    </section>
  );
}

export function DiskPanel({ data, onOpenCleanup }: { data: Overview; onOpenCleanup: () => void }) {
  return (
    <section className="sys-card" aria-labelledby="sys-disk">
      <h2 id="sys-disk">Ổ đĩa</h2>
      {data.disks.length === 0 ? <p className="sys-muted">Không đọc được ổ đĩa nào.</p> : (
        <ul className="sys-disks">
          {data.disks.map((d) => {
            const used = Math.max(0, d.total - d.available);
            const pct = pctOf(used, d.total);
            const lv = levelFor("disk", pct);
            const freePct = d.total > 0 ? (d.available / d.total) * 100 : 0;
            return (
              <li key={d.mount}>
                <div className="sys-row"><strong>{d.mount}</strong><span><StatusPill {...lv} /> {pct}% đã dùng</span></div>
                <Segments pct={pct} level={lv.level} label={`Ổ ${d.mount} đã dùng`} />
                <p className="sys-plain">Còn trống <b>{formatBytes(d.available)}</b> ≈ {pctText(freePct)} ổ đĩa ({formatBytes(used)} / {formatBytes(d.total)}).</p>
                {lv.level === "danger" ? (
                  <p className="sys-hint danger">Ổ đĩa gần hết chỗ nên máy có thể chậm và dễ lỗi khi cập nhật. Thử <button type="button" className="sys-link" onClick={onOpenCleanup}>quét dọn rác</button> để lấy lại dung lượng.</p>
                ) : lv.level === "warn" ? <p className="sys-hint">Ổ đang đầy dần, nên theo dõi và dọn bớt tệp không dùng.</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const PRESSURE_TEXT = { normal: "Bình thường", warn: "Hơi cao", critical: "Rất cao" } as const;
const PRESSURE_LEVEL: Record<"normal" | "warn" | "critical", Level> = { normal: "ok", warn: "warn", critical: "danger" };

/** Đồ thị áp lực bộ nhớ (SVG): trục 0-100, chỉ giữ trong bộ nhớ trang, không lưu. */
function PressureChart({ points, level }: { points: number[]; level: Level }) {
  const W = 300; const H = 60; const max = 60;
  const step = W / (max - 1);
  const x0 = W - (points.length - 1) * step;
  const coords = points.map((v, i) => `${(x0 + i * step).toFixed(1)},${(H - (Math.min(100, Math.max(0, v)) / 100) * H).toFixed(1)}`);
  return (
    <svg className={"sys-chart " + level} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={points.length ? `Áp lực bộ nhớ gần nhất ${Math.round(points[points.length - 1] ?? 0)}%` : "Chưa có số liệu áp lực bộ nhớ"}>
      <line className="sys-chart-grid" x1="0" x2={W} y1={H * 0.5} y2={H * 0.5} />
      {coords.length > 1 ? <>
        <polygon className="sys-chart-area" points={`${x0.toFixed(1)},${H} ${coords.join(" ")} ${W},${H}`} />
        <polyline className="sys-chart-line" points={coords.join(" ")} fill="none" vectorEffect="non-scaling-stroke" />
      </> : null}
    </svg>
  );
}

/** Tóm tắt bộ nhớ đầu tab Bộ nhớ (trước bảng tiến trình), số thật từ `vm_stat`/`sysctl`/hệ điều hành (macOS); nơi không có thì hiện số RAM chung. */
export function MemorySummary({ data, history }: { data: Overview; history: number[] }) {
  const { ram, memory, pressure } = data;
  const used = memory?.used ?? ram.used;
  const usedPct = pctOf(used, ram.total);
  const fallback = levelFor("ram", usedPct);
  const level: Level = pressure ? PRESSURE_LEVEL[pressure.level] : fallback.level;
  const label = pressure ? PRESSURE_TEXT[pressure.level] : fallback.label;
  const plain = level === "ok"
    ? "Bộ nhớ còn thoải mái, máy chạy bình thường."
    : level === "warn"
      ? "Bộ nhớ đang căng dần, máy có thể chậm khi mở thêm ứng dụng nặng."
      : "Bộ nhớ gần cạn, máy đang phải nén và đổi dữ liệu ra ổ đĩa. Nên đóng bớt ứng dụng.";
  const parts: { key: string; name: string; hint: string; bytes: number }[] = memory ? [
    { key: "app", name: "Ứng dụng", hint: "App Memory: bộ nhớ các ứng dụng đang giữ (không tính phần có thể thu hồi ngay).", bytes: memory.app },
    { key: "wired", name: "Có dây", hint: "Wired: bộ nhớ hệ thống ghim cố định, không thể nén hay đổi ra ổ đĩa.", bytes: memory.wired },
    { key: "compressed", name: "Đã nén", hint: "Compressed: dữ liệu ít dùng được nén lại để tiết kiệm chỗ. Cao nghĩa là RAM đang eo hẹp.", bytes: memory.compressed },
  ] : [];
  return (
    <section className="sys-card sys-memsum" aria-labelledby="sys-memsum">
      <div className="sys-card-title"><h2 id="sys-memsum">Tóm tắt bộ nhớ</h2><StatusPill level={level} label={label} /></div>
      <div className="sys-memsum-grid">
        <div className="sys-memsum-chart">
          <h3><Term hint="Memory Pressure: mức hệ điều hành phải vất vả để giữ đủ RAM. Xanh là ổn, vàng là căng, đỏ là thiếu.">Áp lực bộ nhớ</Term></h3>
          {pressure ? <PressureChart points={history} level={level} /> : <p className="sys-muted">Hệ điều hành này không cung cấp áp lực bộ nhớ.</p>}
          <p className="sys-plain">{plain}</p>
        </div>
        <dl className="sys-facts sys-memsum-facts">
          <div><dt><Term hint="Physical Memory: tổng RAM gắn trong máy.">Bộ nhớ vật lý</Term></dt><dd>{formatBytes(ram.total)}</dd></div>
          <div><dt><Term hint="Memory Used: Ứng dụng + Có dây + Đã nén, giống số của Activity Monitor.">Đang dùng</Term></dt><dd>{formatBytes(used)} <small>({usedPct}%)</small></dd></div>
          <div><dt><Term hint="Cached Files: tệp đệm giữ trong RAM để mở nhanh hơn, hệ thống tự trả lại khi cần.">Tệp đệm</Term></dt><dd>{memory ? formatBytes(memory.cached) : "Không rõ"}</dd></div>
          <div><dt><Term hint="Swap Used: phần ổ đĩa được mượn làm RAM tạm. Nhiều swap thường làm máy chậm.">Swap đã dùng</Term></dt><dd>{ram.swapTotal ? formatBytes(ram.swapUsed) : "Không dùng"}</dd></div>
        </dl>
        {parts.length ? (
          <div className="sys-memsum-parts">
            <div className="sys-stack" role="img" aria-label={parts.map((p) => `${p.name} ${formatBytes(p.bytes)}`).join(", ")}>
              {parts.map((p) => <span key={p.key} className={"seg-" + p.key} style={{ width: (ram.total > 0 ? (p.bytes / ram.total) * 100 : 0) + "%" }} />)}
            </div>
            <dl className="sys-facts">
              {parts.map((p) => <div key={p.key}><dt><i className={"sys-dot seg-" + p.key} aria-hidden="true" /><Term hint={p.hint}>{p.name}</Term></dt><dd>{formatBytes(p.bytes)}</dd></div>)}
            </dl>
          </div>
        ) : null}
      </div>
    </section>
  );
}

const iconCache = new Map<string, string | null>();
const iconPending = new Map<string, Promise<string | null>>();
const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

function loadIcon(app: string): Promise<string | null> {
  const pending = iconPending.get(app);
  if (pending) return pending;
  const p = appIcon(app).catch(() => null).then((url) => { iconCache.set(app, url); iconPending.delete(app); return url; });
  iconPending.set(app, p);
  return p;
}

function hue(text: string) { let h = 0; for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }

/** Icon ứng dụng: tải lười theo gói `.app` (cache phía UI); không có icon thì hiện chữ cái màu hoặc ký hiệu terminal. */
export function AppIcon({ app, name }: { app: string | null; name: string }) {
  const [src, setSrc] = useState<string | null>(app ? iconCache.get(app) ?? null : null);
  useEffect(() => {
    if (!app) { setSrc(null); return; }
    if (iconCache.has(app)) { setSrc(iconCache.get(app) ?? null); return; }
    let alive = true;
    void loadIcon(app).then((url) => { if (alive) setSrc(url); });
    return () => { alive = false; };
  }, [app]);
  if (src) return <img className="sys-app-icon" src={src} alt="" width={24} height={24} />;
  if (!app && isMac && /^com\.apple\./i.test(name)) {
    return <span className="sys-app-icon sys-app-sys" aria-hidden="true" title="Tiến trình hệ thống"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></svg></span>;
  }
  if (!app && isMac) return <span className="sys-app-icon sys-app-term" aria-hidden="true">&gt;_</span>;
  const h = hue(name);
  return <span className="sys-app-icon sys-app-letter" aria-hidden="true" style={{ background: `hsl(${h} 55% 45%)` }}>{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}

export type SortKey = "name" | "cpu" | "memory" | "threads" | "pid" | "user";
export type SortState = { key: SortKey; dir: "asc" | "desc" };

const COLUMNS: { key: SortKey; label: string; num: boolean; hint?: string }[] = [
  { key: "name", label: "Tên tiến trình", num: false },
  { key: "cpu", label: "% CPU", num: true, hint: "100% nghĩa là dùng đầy một lõi CPU." },
  { key: "memory", label: "Bộ nhớ", num: true, hint: "RAM vật lý tiến trình đang giữ." },
  { key: "threads", label: "Luồng", num: true, hint: "Số luồng xử lý song song của tiến trình." },
  { key: "pid", label: "PID", num: true, hint: "Mã số hệ điều hành gán cho tiến trình." },
  { key: "user", label: "Người dùng", num: false },
];

export function sortProcesses(list: Proc[], { key, dir }: SortState): Proc[] {
  const sign = dir === "asc" ? 1 : -1;
  const val = (p: Proc): number | string => key === "name" ? p.name.toLowerCase() : key === "user" ? (p.user ?? "").toLowerCase() : key === "cpu" ? p.cpu ?? -1 : key === "threads" ? p.threads ?? -1 : p[key];
  return [...list].sort((a, b) => {
    const x = val(a); const y = val(b);
    const c = typeof x === "string" && typeof y === "string" ? x.localeCompare(y, "vi") : Number(x) - Number(y);
    return c * sign || a.pid - b.pid;
  });
}

export function ProcessTable({ data, sort, onSort }: { data: Overview; sort: SortState; onSort: (key: SortKey) => void }) {
  const rows = sortProcesses(data.processes, sort);
  const max = Math.max(1, ...rows.map((p) => p.memory));
  return (
    <div className="sys-table-wrap">
      <table className="sys-table">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" className={c.num ? "num" : ""} aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" className="sys-th" onClick={() => onSort(c.key)} title={c.hint}>
                  {c.label}<span aria-hidden="true">{sort.key === c.key ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={COLUMNS.length} className="sys-muted">Không có tiến trình nào khớp.</td></tr> : null}
          {rows.map((p) => (
            <tr key={p.pid}>
              <td title={p.app ?? p.name}>
                <span className="sys-proc"><AppIcon app={p.app} name={p.appName ?? p.name} />
                  <span className="sys-proc-name">{p.name}{p.appName && p.appName !== p.name ? <small> · {p.appName}</small> : null}</span>
                </span>
              </td>
              <td className="num">{p.cpu === null ? "…" : p.cpu.toFixed(1)}</td>
              <td className="num sys-ram-cell">
                <span className="sys-ram-num">{formatBytes(p.memory)}</span>
                <span className="sys-ram-bar" aria-hidden="true"><span style={{ width: Math.max(2, (p.memory / max) * 100) + "%" }} /></span>
              </td>
              <td className="num">{p.threads ?? "–"}</td>
              <td className="num">{p.pid}</td>
              <td>{p.user ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
