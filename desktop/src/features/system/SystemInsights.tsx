import { appIcon, formatBytes, type Overview, type Proc } from '@/features/system/system-api';
import { useEffect, useState, type ReactNode } from 'react';

export type Level = 'ok' | 'warn' | 'danger';

/** Lớp Tailwind dùng chung cho trang "Máy của tôi" (SystemPage và SystemInsights). */
export const sys = {
  muted: 'm-0 text-[13px] leading-normal text-pretty text-(--muted)',
  card: 'min-w-0 flex-none rounded-[14px] border border-(--line) bg-(--surface) p-4.5',
  cardH2: 'm-0 mb-2 text-[16px] text-(--ink)',
  cardTitle: 'mb-2 flex items-center justify-between gap-2.5',
  cardTitleH2: 'm-0 text-[16px] text-(--ink)',
  plain: 'm-0 text-[14px] leading-normal',
  facts:
    'm-0 mt-3 grid gap-1.5 text-[13px] [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-(--muted) [&_dd]:m-0 [&_dd]:text-right [&_dd]:tabular-nums',
  warn: 'm-0 mt-1.5 rounded-lg border border-[#d9a21b] bg-[#d9a21b1a] px-2.5 py-2 text-[13px] text-[#8a5a00] dark:text-[#f2c35c]',
  alert:
    'm-0 mt-2 rounded-[9px] border border-[#e5484d] bg-[#e5484d14] px-3 py-2.5 text-[14px] text-[#b42318] dark:text-[#ff9595]',
  // "!" vì `button { color: inherit }` và `font: inherit` toàn cục không nằm trong layer.
  link: 'cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px]! text-(--blue)! disabled:cursor-default! disabled:text-(--muted)!',
  focus: '[&_:focus-visible]:outline-2! [&_:focus-visible]:outline-offset-2! [&_:focus-visible]:outline-(--blue)!',
};

const pillTone: Record<Level, string> = {
  ok: 'text-[#1a7f4b] dark:text-[#6fd6a0]',
  warn: 'text-[#b25e00] dark:text-[#ffb454]',
  danger: 'text-[#c93b3b] dark:text-[#ff8a8a]',
};
// Trong dòng ổ đĩa, `.sys-disks .sys-row span` làm mờ màu sáng của pill; màu tối vẫn theo mức.
const pillMuted: Record<Level, string> = {
  ok: 'text-(--muted) dark:text-[#6fd6a0]',
  warn: 'text-(--muted) dark:text-[#ffb454]',
  danger: 'text-(--muted) dark:text-[#ff8a8a]',
};
const toneBar: Record<Level, string> = { ok: 'bg-(--blue)', warn: 'bg-[#d99100]', danger: 'bg-[#e5484d]' };
const toneStroke: Record<Level, string> = {
  ok: 'stroke-(color:--blue)',
  warn: 'stroke-[#d99100]',
  danger: 'stroke-[#e5484d]',
};
const chartTone: Record<Level, { line: string; area: string }> = {
  ok: { line: 'stroke-[#1a9d5c]', area: 'fill-[#1a9d5c33]' },
  warn: { line: 'stroke-[#d99100]', area: 'fill-[#d9910033]' },
  danger: { line: 'stroke-[#e5484d]', area: 'fill-[#e5484d33]' },
};
const segColor: Record<string, string> = { app: 'bg-[#3b82f6]', wired: 'bg-[#d99100]', compressed: 'bg-[#8b5cf6]' };

const pctOf = (value: number, max: number) =>
  max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;

/** Ngưỡng theo mức dùng: RAM/CPU hơi cao từ 75%/70%, rất cao từ 90%. Ổ đĩa: đầy dần từ 80%, gần hết từ 90%. */
export function levelFor(kind: 'ram' | 'cpu' | 'disk', pct: number): { level: Level; label: string } {
  const warn = { cpu: 70, ram: 75, disk: 80 }[kind];
  if (pct >= 90) return { level: 'danger', label: kind === 'disk' ? 'Gần đầy' : 'Rất cao' };
  if (pct >= warn) return { level: 'warn', label: kind === 'disk' ? 'Đang đầy dần' : 'Hơi cao' };
  return { level: 'ok', label: 'Bình thường' };
}

/** Thuật ngữ có giải thích: rê chuột hoặc focus bằng bàn phím để đọc (title + aria-label). */
export function Term({ children, hint }: { children: ReactNode; hint: string }) {
  return (
    <span
      className="cursor-help [border-bottom:1px_dotted_var(--muted)]"
      tabIndex={0}
      title={hint}
      aria-label={`${typeof children === 'string' ? children : ''}: ${hint}`}
    >
      {children}
    </span>
  );
}

export function StatusPill({ level, label, muted }: { level: Level; label: string; muted?: boolean }) {
  return (
    <span
      className={
        'rounded-full border border-current px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap ' +
        (muted ? pillMuted : pillTone)[level]
      }
    >
      {label}
    </span>
  );
}

/** Vòng tròn tiến độ: số % ở giữa, màu theo mức. */
export function Gauge({
  pct,
  level,
  label,
  caption,
}: {
  pct: number | null;
  level: Level;
  label: string;
  caption?: string;
}) {
  const radius = 38;
  const count = 2 * Math.PI * radius;
  const shown = pct ?? 0;
  return (
    <div
      className="relative size-24 flex-none [&_svg]:size-full"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(pct != null && { 'aria-valuenow': pct })}
      aria-valuetext={pct === null ? 'Đang đo' : `${pct}%`}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="fill-none stroke-(color:--line) stroke-10" cx="50" cy="50" r={radius} />
        <circle
          className={
            'fill-none stroke-10 [stroke-linecap:round] transition-[stroke-dasharray] duration-300 ease-[ease] max-[900px]:transition-none ' +
            toneStroke[level]
          }
          cx="50"
          cy="50"
          r={radius}
          strokeDasharray={`${(count * shown) / 100} ${count}`}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <span className="absolute inset-0 grid place-content-center text-center text-[18px] [&_small]:text-[11px] [&_small]:text-(--muted)">
        <b>{pct === null ? '…' : pct + '%'}</b>
        {caption ? <small>{caption}</small> : null}
      </span>
    </div>
  );
}

/** Thanh phân đoạn 10 ô cho ổ đĩa. */
function Segments({ pct, level, label }: { pct: number; level: Level; label: string }) {
  const lit = Math.round(pct / 10);
  return (
    <div
      className="mb-1.5 grid grid-cols-10 gap-[3px]"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`${pct}%`}
    >
      {Array.from({ length: 10 }, (_ignored, index) => (
        <span key={index} className={'h-2.5 rounded-[3px] ' + (index < lit ? toneBar[level] : 'bg-(--line)')} />
      ))}
    </div>
  );
}

function pctText(count: number) {
  return count > 0 && count < 1 ? '<1%' : Math.round(count) + '%';
}

export function CpuPanel({ data }: { data: Overview }) {
  const cpuPct = data.cpuUsage === null ? null : Math.min(100, Math.round(data.cpuUsage));
  const lv = levelFor('cpu', cpuPct ?? 0);
  const item = data.cpuTimes;
  return (
    <section className={sys.card} aria-labelledby="sys-cpu">
      <div className={sys.cardTitle}>
        <h2 className={sys.cardTitleH2} id="sys-cpu">
          CPU
        </h2>
        {cpuPct === null ? null : <StatusPill {...lv} />}
      </div>
      <div className="flex items-center gap-4">
        <Gauge pct={cpuPct} level={lv.level} label="CPU đang dùng" />
        {renderCpuDescription(cpuPct, data, lv)}
      </div>
      <dl className={sys.facts}>
        <div>
          <dt>
            <Term hint="Phần CPU do ứng dụng của bạn dùng.">Người dùng</Term>
          </dt>
          <dd>{item ? pctText(item.user) : 'Đang đo'}</dd>
        </div>
        <div>
          <dt>
            <Term hint="Phần CPU do hệ điều hành dùng để chạy máy.">Hệ thống</Term>
          </dt>
          <dd>{item ? pctText(item.system) : 'Đang đo'}</dd>
        </div>
        <div>
          <dt>
            <Term hint="Phần CPU đang rảnh.">Rảnh</Term>
          </dt>
          <dd>{item ? pctText(item.idle) : 'Đang đo'}</dd>
        </div>
        <div>
          <dt>Số tiến trình</dt>
          <dd>{data.processCount.toLocaleString('vi-VN')}</dd>
        </div>
        <div>
          <dt>Hệ điều hành</dt>
          <dd>{data.os || 'Không rõ'}</dd>
        </div>
      </dl>
    </section>
  );
}

function renderCpuDescription(cpuPct: number | null, data: Overview, lv: { level: Level; label: string }) {
  return (
    <p className={sys.plain}>
      {cpuPct === null ? (
        'Đang đo lần đầu, vài giây nữa sẽ có số.'
      ) : (
        <>
          Đang bận <b>{cpuPct}%</b> công suất, tính trung bình trên <b>{data.cpuCores}</b>{' '}
          <Term hint="Lõi là đơn vị xử lý của CPU. Nhiều lõi giúp làm được nhiều việc cùng lúc.">lõi</Term>.{' '}
          {lv.level === 'ok'
            ? 'Máy đang rảnh tay.'
            : lv.level === 'warn'
              ? 'Máy khá bận, có thể hơi chậm.'
              : 'Máy đang rất bận, hãy xem tiến trình nào tốn CPU nhất bên dưới.'}
        </>
      )}
    </p>
  );
}

export function DiskPanel({ data, onOpenCleanup }: { data: Overview; onOpenCleanup: () => void }) {
  return (
    <section className={sys.card} aria-labelledby="sys-disk">
      <h2 className={sys.cardH2} id="sys-disk">
        Ổ đĩa
      </h2>
      {data.disks.length === 0 ? (
        <p className={sys.muted}>Không đọc được ổ đĩa nào.</p>
      ) : (
        <ul className="m-0 grid list-none gap-3.5 p-0">
          {data.disks.map((data) => {
            const used = Math.max(0, data.total - data.available);
            const pct = pctOf(used, data.total);
            const lv = levelFor('disk', pct);
            const freePct = data.total > 0 ? (data.available / data.total) * 100 : 0;
            return (
              <li key={data.mount}>
                <div className="mb-1.5 flex flex-wrap justify-between gap-3 text-[13px]">
                  <strong>{data.mount}</strong>
                  <span className="text-(--muted) tabular-nums">
                    <StatusPill {...lv} muted /> {pct}% đã dùng
                  </span>
                </div>
                <Segments pct={pct} level={lv.level} label={`Ổ ${data.mount} đã dùng`} />
                <p className={sys.plain}>
                  Còn trống <b>{formatBytes(data.available)}</b> ≈ {pctText(freePct)} ổ đĩa ({formatBytes(used)} /{' '}
                  {formatBytes(data.total)}).
                </p>
                {lv.level === 'danger' ? (
                  <p className="m-0 mt-1.5 text-[13px] text-[#c93b3b]">
                    Ổ đĩa gần hết chỗ nên máy có thể chậm và dễ lỗi khi cập nhật. Thử{' '}
                    <button type="button" className={sys.link} onClick={onOpenCleanup}>
                      quét dọn rác
                    </button>{' '}
                    để lấy lại dung lượng.
                  </p>
                ) : lv.level === 'warn' ? (
                  <p className="m-0 mt-1.5 text-[13px] text-(--muted)">
                    Ổ đang đầy dần, nên theo dõi và dọn bớt tệp không dùng.
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const PRESSURE_TEXT = { normal: 'Bình thường', warn: 'Hơi cao', critical: 'Rất cao' } as const;
const PRESSURE_LEVEL: Record<'normal' | 'warn' | 'critical', Level> = {
  normal: 'ok',
  warn: 'warn',
  critical: 'danger',
};

/** Đồ thị áp lực bộ nhớ (SVG): trục 0-100, chỉ giữ trong bộ nhớ trang, không lưu. */
function PressureChart({ points, level }: { points: number[]; level: Level }) {
  const value = 300;
  const height = 60;
  const max = 60;
  const step = value / (max - 1);
  const x0 = value - (points.length - 1) * step;
  const coords = points.map(
    (value, index) =>
      `${(x0 + index * step).toFixed(1)},${(height - (Math.min(100, Math.max(0, value)) / 100) * height).toFixed(1)}`,
  );
  return (
    <svg
      className="mb-2 block h-16 w-full rounded-lg border border-(--line) bg-(--surface)"
      viewBox={`0 0 ${value} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={
        points.length
          ? `Áp lực bộ nhớ gần nhất ${Math.round(points[points.length - 1] ?? 0)}%`
          : 'Chưa có số liệu áp lực bộ nhớ'
      }
    >
      <line
        className="stroke-(color:--line) [stroke-dasharray:3_3]"
        x1="0"
        x2={value}
        y1={height * 0.5}
        y2={height * 0.5}
      />
      {coords.length > 1 ? (
        <>
          <polygon
            className={chartTone[level].area}
            points={`${x0.toFixed(1)},${height} ${coords.join(' ')} ${value},${height}`}
          />
          <polyline
            className={'stroke-2 ' + chartTone[level].line}
            points={coords.join(' ')}
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        </>
      ) : null}
    </svg>
  );
}

/** Tóm tắt bộ nhớ đầu tab Bộ nhớ (trước bảng tiến trình), số thật từ `vm_stat`/`sysctl`/hệ điều hành (macOS); nơi không có thì hiện số RAM chung. */
export function MemorySummary({ data, history }: { data: Overview; history: number[] }) {
  const { ram, memory, pressure } = data;
  const used = memory?.used ?? ram.used;
  const usedPct = pctOf(used, ram.total);
  const fallback = levelFor('ram', usedPct);
  const level: Level = pressure ? PRESSURE_LEVEL[pressure.level] : fallback.level;
  const label = pressure ? PRESSURE_TEXT[pressure.level] : fallback.label;
  const plain =
    level === 'ok'
      ? 'Bộ nhớ còn thoải mái, máy chạy bình thường.'
      : level === 'warn'
        ? 'Bộ nhớ đang căng dần, máy có thể chậm khi mở thêm ứng dụng nặng.'
        : 'Bộ nhớ gần cạn, máy đang phải nén và đổi dữ liệu ra ổ đĩa. Nên đóng bớt ứng dụng.';
  const parts: { key: string; name: string; hint: string; bytes: number }[] = memory
    ? [
        {
          key: 'app',
          name: 'Ứng dụng',
          hint: 'App Memory: bộ nhớ các ứng dụng đang giữ (không tính phần có thể thu hồi ngay).',
          bytes: memory.app,
        },
        {
          key: 'wired',
          name: 'Có dây',
          hint: 'Wired: bộ nhớ hệ thống ghim cố định, không thể nén hay đổi ra ổ đĩa.',
          bytes: memory.wired,
        },
        {
          key: 'compressed',
          name: 'Đã nén',
          hint: 'Compressed: dữ liệu ít dùng được nén lại để tiết kiệm chỗ. Cao nghĩa là RAM đang eo hẹp.',
          bytes: memory.compressed,
        },
      ]
    : [];
  function renderMemoryUsage() {
    return (
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-5 max-[900px]:grid-cols-1">
        <div>
          <h3 className="m-0 mb-1.5 text-[13px] font-semibold text-(--muted)">
            <Term hint="Memory Pressure: mức hệ điều hành phải vất vả để giữ đủ RAM. Xanh là ổn, vàng là căng, đỏ là thiếu.">
              Áp lực bộ nhớ
            </Term>
          </h3>
          {pressure ? (
            <PressureChart points={history} level={level} />
          ) : (
            <p className={sys.muted}>Hệ điều hành này không cung cấp áp lực bộ nhớ.</p>
          )}
          <p className={sys.plain}>{plain}</p>
        </div>
        <dl className={sys.facts + ' mt-0!'}>
          <div>
            <dt>
              <Term hint="Physical Memory: tổng RAM gắn trong máy.">Bộ nhớ vật lý</Term>
            </dt>
            <dd>{formatBytes(ram.total)}</dd>
          </div>
          <div>
            <dt>
              <Term hint="Memory Used: Ứng dụng + Có dây + Đã nén, giống số của Activity Monitor.">Đang dùng</Term>
            </dt>
            <dd>
              {formatBytes(used)} <small>({usedPct}%)</small>
            </dd>
          </div>
          <div>
            <dt>
              <Term hint="Cached Files: tệp đệm giữ trong RAM để mở nhanh hơn, hệ thống tự trả lại khi cần.">
                Tệp đệm
              </Term>
            </dt>
            <dd>{memory ? formatBytes(memory.cached) : 'Không rõ'}</dd>
          </div>
          <div>
            <dt>
              <Term hint="Swap Used: phần ổ đĩa được mượn làm RAM tạm. Nhiều swap thường làm máy chậm.">
                Swap đã dùng
              </Term>
            </dt>
            <dd>{ram.swapTotal ? formatBytes(ram.swapUsed) : 'Không dùng'}</dd>
          </div>
        </dl>
        {parts.length ? renderMemoryChart(parts, ram) : null}
      </div>
    );
  }

  return (
    <section className={sys.card} aria-labelledby="sys-memsum">
      <div className={sys.cardTitle}>
        <h2 className={sys.cardTitleH2} id="sys-memsum">
          Tóm tắt bộ nhớ
        </h2>
        <StatusPill level={level} label={label} />
      </div>
      {renderMemoryUsage()}
    </section>
  );
}

const iconBox = 'size-6 flex-[0_0_24px] rounded-md object-contain';
const iconCache = new Map<string, string | null>();
const iconPending = new Map<string, Promise<string | null>>();
const isMac = /Mac/i.test(globalThis.navigator?.platform ?? '');

function renderMemoryChart(
  parts: { key: string; name: string; hint: string; bytes: number }[],
  ram: Overview['ram'],
): ReactNode {
  return (
    <div>
      <div
        className="mb-2.5 flex h-2.5 overflow-hidden rounded-full bg-(--line)"
        role="img"
        aria-label={parts.map((part) => `${part.name} ${formatBytes(part.bytes)}`).join(', ')}
      >
        {parts.map((part) => (
          <span
            key={part.key}
            className={'block h-full ' + segColor[part.key]}
            style={{ width: (ram.total > 0 ? (part.bytes / ram.total) * 100 : 0) + '%' }}
          />
        ))}
      </div>
      <dl className={sys.facts}>
        {parts.map((part) => (
          <div key={part.key}>
            <dt>
              <i className={'mr-1.5 inline-block size-[9px] rounded-full ' + segColor[part.key]} aria-hidden="true" />
              <Term hint={part.hint}>{part.name}</Term>
            </dt>
            <dd>{formatBytes(part.bytes)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function loadIcon(app: string): Promise<string | null> {
  const pending = iconPending.get(app);
  if (pending) return pending;
  const promise = appIcon(app)
    .catch(() => null)
    .then((url) => {
      iconCache.set(app, url);
      iconPending.delete(app);
      return url;
    });
  iconPending.set(app, promise);
  return promise;
}

function hue(text: string) {
  let height = 0;
  for (const ch of text) height = (height * 31 + ch.charCodeAt(0)) % 360;
  return height;
}

/** Icon ứng dụng: tải lười theo gói `.app` (cache phía UI); không có icon thì hiện chữ cái màu hoặc ký hiệu terminal. */
export function AppIcon({ app, name }: { app: string | null; name: string }) {
  const [src, setSrc] = useState<string | null>(app ? (iconCache.get(app) ?? null) : null);
  useEffect(() => {
    if (!app) {
      setSrc(null);
      return;
    }
    if (iconCache.has(app)) {
      setSrc(iconCache.get(app) ?? null);
      return;
    }
    let alive = true;
    void loadIcon(app).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [app]);
  if (src) return <img className={iconBox} src={src} alt="" width={24} height={24} />;
  if (!app && isMac && /^com\.apple\./i.test(name)) {
    return (
      <span
        className={
          iconBox +
          ' inline-grid place-items-center bg-[color-mix(in_srgb,var(--muted)_22%,transparent)] text-(--muted)'
        }
        aria-hidden="true"
        title="Tiến trình hệ thống"
      >
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="6" y="6" width="12" height="12" rx="2" />
          <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
        </svg>
      </span>
    );
  }
  if (!app && isMac)
    return (
      <span
        className={
          iconBox +
          ' inline-grid place-items-center bg-[#2b2b2b] font-[ui-monospace,monospace] text-[10px] font-bold text-white'
        }
        aria-hidden="true"
      >
        &gt;_
      </span>
    );
  const height = hue(name);
  return (
    <span
      className={iconBox + ' inline-grid place-items-center text-[12px] font-bold text-white'}
      aria-hidden="true"
      style={{ background: `hsl(${height} 55% 45%)` }}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

export type SortKey = 'name' | 'cpu' | 'memory' | 'threads' | 'pid' | 'user';
export type SortState = { key: SortKey; dir: 'asc' | 'desc' };

const COLUMNS: { key: SortKey; label: string; num: boolean; hint?: string }[] = [
  { key: 'name', label: 'Tên tiến trình', num: false },
  { key: 'cpu', label: '% CPU', num: true, hint: '100% nghĩa là dùng đầy một lõi CPU.' },
  { key: 'memory', label: 'Bộ nhớ', num: true, hint: 'RAM vật lý tiến trình đang giữ.' },
  { key: 'threads', label: 'Luồng', num: true, hint: 'Số luồng xử lý song song của tiến trình.' },
  { key: 'pid', label: 'PID', num: true, hint: 'Mã số hệ điều hành gán cho tiến trình.' },
  { key: 'user', label: 'Người dùng', num: false },
];

export function sortProcesses(list: Proc[], { key, dir }: SortState): Proc[] {
  const sign = dir === 'asc' ? 1 : -1;
  const val = (process: Proc): number | string =>
    key === 'name'
      ? process.name.toLowerCase()
      : key === 'user'
        ? (process.user ?? '').toLowerCase()
        : key === 'cpu'
          ? (process.cpu ?? -1)
          : key === 'threads'
            ? (process.threads ?? -1)
            : process[key];
  return [...list].sort((left, right) => {
    const leftValue = val(left);
    const rightValue = val(right);
    const count =
      typeof leftValue === 'string' && typeof rightValue === 'string'
        ? leftValue.localeCompare(rightValue, 'vi')
        : Number(leftValue) - Number(rightValue);
    return count * sign || left.pid - right.pid;
  });
}

const th = 'border-b border-(--line) px-2.5 py-[7px] font-semibold text-(--muted)';
const td = 'box-border h-11 border-b border-(--line) px-2.5 py-[7px] align-middle';
const tdFirst = 'max-w-[360px] overflow-hidden text-ellipsis whitespace-nowrap';
const num = ' text-right tabular-nums whitespace-nowrap';

export function ProcessTable({
  data,
  sort,
  onSort,
}: {
  data: Overview;
  sort: SortState;
  onSort: (key: SortKey) => void;
}) {
  const rows = sortProcesses(data.processes, sort);
  const max = Math.max(1, ...rows.map((process) => process.memory));
  return (
    <div className="mt-2.5 overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            {COLUMNS.map((item) => (
              <th
                key={item.key}
                scope="col"
                className={th + (item.num ? ' text-right tabular-nums whitespace-nowrap' : ' text-left')}
                aria-sort={sort.key === item.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button
                  type="button"
                  className="cursor-pointer border-0 bg-transparent p-0 font-semibold! whitespace-nowrap hover:text-(--ink)!"
                  onClick={() => onSort(item.key)}
                  title={item.hint}
                >
                  {item.label}
                  <span aria-hidden="true">{sort.key === item.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length} className={td + ' ' + tdFirst + ' ' + sys.muted}>
                Không có tiến trình nào khớp.
              </td>
            </tr>
          ) : null}
          {rows.map((process) => (
            <tr key={process.pid}>
              <td className={td + ' ' + tdFirst + ' text-left'} title={process.app ?? process.name}>
                <span className="flex min-w-0 items-center gap-2">
                  <AppIcon app={process.app} name={process.appName ?? process.name} />
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                    {process.name}
                    {process.appName && process.appName !== process.name ? (
                      <small className="text-(--muted)"> · {process.appName}</small>
                    ) : null}
                  </span>
                </span>
              </td>
              <td className={td + num}>{process.cpu === null ? '…' : process.cpu.toFixed(1)}</td>
              <td className={td + num + ' min-w-[150px]'}>
                <span className="block text-right leading-[1.2] tabular-nums">{formatBytes(process.memory)}</span>
                <span
                  className="mt-1 mb-0 ml-auto block h-[3px] overflow-hidden rounded-full bg-(--line) [&>span]:block [&>span]:h-full [&>span]:bg-(--blue)"
                  aria-hidden="true"
                >
                  <span style={{ width: Math.max(2, (process.memory / max) * 100) + '%' }} />
                </span>
              </td>
              <td className={td + num}>{process.threads ?? '–'}</td>
              <td className={td + num}>{process.pid}</td>
              <td className={td + ' text-left'}>{process.user ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
