import { ui } from '@/components/ui';
import { isTauri } from '@tauri-apps/api/core';
import { requestLuminaCli } from '@/shared/luminaCli';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

type Child = {
  pid: number;
  label: string;
  kind: string;
  cpu: number;
  memory: number;
  runSecs: number;
  stoppable: boolean;
};
type Snapshot = {
  appPid: number;
  appMemory: number;
  appCpu: number;
  totalMemory: number;
  totalCpu: number;
  machineMemoryTotal: number;
  machineMemoryUsed: number;
  machineCpu: number;
  cpuCores: number;
  cpuReady: boolean;
  children: Child[];
};

const H2 = 'm-0 mb-2 flex items-center gap-2 text-base';
const POLL_MS = 2000;
const HISTORY = 30; // 30 mẫu x 2 giây = ~60 giây
const WARN_BYTES = 1.5 * 1024 ** 3;

const mb = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
const pct = (count: number) => `${count.toFixed(count < 10 ? 1 : 0)}%`;
function duration(secs: number) {
  if (secs < 60) return `${secs} giây`;
  if (secs < 3600) return `${Math.floor(secs / 60)} phút ${secs % 60} giây`;
  return `${Math.floor(secs / 3600)} giờ ${Math.floor((secs % 3600) / 60)} phút`;
}

const Warn = ({ children }: { children: ReactNode }) => (
  <span
    className="rounded-full bg-[#fff3d6] px-2.25 py-0.5 text-xs font-semibold text-[#8a5a00] dark:bg-[#4a3a12] dark:text-[#f5d27a]"
    title="Chỉ là thông tin, Lumina không tự dừng gì."
  >
    {children}
  </span>
);

function Bar({ value, label }: { value: number; label: string }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-[#eceee9] dark:bg-(--raised)"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <span
        className="block h-full bg-(--blue) transition-[width] duration-400 ease-in-out"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

function Spark({ values, label, color }: { values: number[]; label: string; color: string }) {
  const width = 240,
    height = 48,
    max = Math.max(...values, 1);
  const step = width / (HISTORY - 1),
    offset = (HISTORY - values.length) * step;
  const points = values
    .map(
      (value, index) =>
        `${(offset + index * step).toFixed(1)},${(height - 2 - (value / max) * (height - 4)).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg
      className="h-12 w-full rounded-md bg-[#f6f7f4] dark:bg-(--raised)"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {values.length > 1 && (
        <polyline points={points} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
}

export function ResourceMonitor() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [mem, setMem] = useState<number[]>([]);
  const [cpu, setCpu] = useState<number[]>([]);
  const [confirm, setConfirm] = useState<Child | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inflight = useRef(false);
  const supported = isTauri();

  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const next = (await requestLuminaCli('resources_snapshot', {})) as Snapshot;
      setSnap(next);
      setError('');
      setMem((values) => [...values, next.totalMemory].slice(-HISTORY));
      if (next.cpuReady) setCpu((values) => [...values, next.totalCpu].slice(-HISTORY));
    } catch (error) {
      setError(typeof error === 'string' ? error : 'Không đọc được tài nguyên từ hệ điều hành.');
    } finally {
      inflight.current = false;
    }
  }, []);

  // Chỉ đọc khi mục đang hiển thị (component được mount) và cửa sổ không bị ẩn.
  useEffect(() => {
    if (!supported) return;
    let timer: number | null = null;
    const start = () => {
      if (timer === null && !document.hidden) {
        void load();
        timer = window.setInterval(() => void load(), POLL_MS);
      }
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const visibility = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', visibility);
    start();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      stop();
    };
  }, [load, supported]);

  useEffect(() => {
    const hTMLDialogElement = dialog.current;
    if (confirm && hTMLDialogElement && !hTMLDialogElement.open) hTMLDialogElement.showModal();
    if (!confirm && hTMLDialogElement?.open) hTMLDialogElement.close();
  }, [confirm]);

  const stopProcess = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      await requestLuminaCli('resources_stop', { pid: confirm.pid });
      setNotice(`Đã gửi yêu cầu dừng ${confirm.label}.`);
    } catch (error) {
      setNotice(typeof error === 'string' ? error : 'Không dừng được tiến trình.');
    } finally {
      setBusy(false);
      setConfirm(null);
      void load();
    }
  };

  const warn = snap !== null && snap.totalMemory > WARN_BYTES;
  // CPU "duy trì cao": 10 mẫu liên tiếp (~20 giây) từ 60% trở lên. Chỉ là nhãn thông tin.
  const cpuHigh = cpu.length >= 10 && cpu.slice(-10).every((value) => value >= 60);
  const memPct = snap && snap.machineMemoryTotal ? (snap.totalMemory / snap.machineMemoryTotal) * 100 : 0;

  return (
    <div className="mx-auto max-w-225">
      <h1 id="account-title">Tài nguyên</h1>
      <p className="mb-4.5 leading-normal text-(--muted)">
        Xem Lumina đang dùng bao nhiêu RAM và CPU. Số liệu do hệ điều hành cung cấp, chỉ hiển thị trên máy này và không
        gửi đi đâu. Chỉ gồm Lumina và tiến trình do Lumina khởi chạy, không liệt kê ứng dụng khác của máy.
      </p>
      {!supported && <p className="text-(--muted)">Theo dõi tài nguyên chỉ có trong ứng dụng máy tính Lumina.</p>}
      {supported && error && (
        <p role="alert" className="text-(--danger)">
          {error}
        </p>
      )}
      {supported && !snap && !error && (
        <p className="text-(--muted)" role="status">
          Đang đọc dữ liệu…
        </p>
      )}
      {snap && (
        <>
          {renderUsageOverview(warn, snap, memPct, mem, cpuHigh, cpu)}
          {renderChildProcesses(notice, snap, setNotice, setConfirm)}
        </>
      )}
      {renderProcessDialog(dialog, setConfirm, confirm, busy, stopProcess)}
    </div>
  );
}

function renderProcessDialog(
  dialog: React.RefObject<HTMLDialogElement | null>,
  setConfirm: (child: Child | null) => void,
  confirm: Child | null,
  busy: boolean,
  stopProcess: () => Promise<void>,
) {
  return (
    <dialog ref={dialog} className={ui.dialog} onCancel={() => setConfirm(null)} onClose={() => setConfirm(null)}>
      <h2 className={H2}>Dừng tiến trình?</h2>
      {confirm && (
        <p>
          {confirm.label} (PID {confirm.pid}) sẽ bị dừng ngay.{' '}
          {confirm.kind === 'agent'
            ? 'Câu trả lời đang chạy của agent sẽ bị hủy và công việc dang dở không được lưu.'
            : 'Agent đang dùng tiến trình này có thể báo lỗi hoặc mất kết nối công cụ.'}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2.5">
        <button
          type="button"
          className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-transparent bg-[#344a3b] px-4.5 text-base leading-tight font-[650] text-white"
          onClick={() => setConfirm(null)}
          disabled={busy}
        >
          Hủy
        </button>
        <button type="button" className={ui.btnPrimary} onClick={() => void stopProcess()} disabled={busy}>
          {busy ? 'Đang dừng…' : 'Dừng'}
        </button>
      </div>
    </dialog>
  );
}

function renderChildProcesses(
  notice: string,
  snap: Snapshot,
  setNotice: (notice: string) => void,
  setConfirm: (child: Child | null) => void,
) {
  return (
    <section aria-label="Tiến trình con">
      <h2 className={H2}>Tiến trình do Lumina khởi chạy</h2>
      {notice && (
        <p role="status" className="text-(--muted)">
          {notice}
        </p>
      )}
      {snap.children.length === 0 ? (
        <p className="text-(--muted)">Hiện chưa có tiến trình con nào. Agent sẽ hiện ở đây khi đang chạy.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse [&_td]:border-b [&_td]:border-(--border) [&_td]:px-2.5 [&_td]:py-2.25 [&_td]:text-left [&_td]:whitespace-nowrap [&_th]:border-b [&_th]:border-(--border) [&_th]:px-2.5 [&_th]:py-2.25 [&_th]:text-left [&_th]:text-[13px] [&_th]:font-semibold [&_th]:whitespace-nowrap [&_th]:text-(--muted)">
            <thead>
              <tr>
                <th>Tên</th>
                <th>PID</th>
                <th>CPU</th>
                <th>RAM</th>
                <th>Chạy được</th>
                <th>
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {snap.children.map((child) => (
                <tr key={child.pid}>
                  <td>{child.label}</td>
                  <td>{child.pid}</td>
                  <td>{snap.cpuReady ? pct(child.cpu) : '…'}</td>
                  <td>{mb(child.memory)}</td>
                  <td>{duration(child.runSecs)}</td>
                  <td>
                    {child.stoppable && (
                      <button
                        type="button"
                        className={ui.btnSecondary}
                        onClick={() => {
                          setNotice('');
                          setConfirm(child);
                        }}
                      >
                        Dừng
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function renderUsageOverview(
  warn: boolean,
  snap: Snapshot,
  memPct: number,
  mem: number[],
  cpuHigh: boolean,
  cpu: number[],
) {
  return (
    <section
      className="mb-6.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] gap-3.5"
      aria-label="Tổng quan"
    >
      <div className="grid gap-2 rounded-[10px] border border-(--border) bg-(--surface) p-4 shadow-(--shadow)">
        <h2 className={H2}>RAM {warn && <Warn>Đang dùng khá nhiều</Warn>}</h2>
        <strong className="text-[28px]">{mb(snap.totalMemory)}</strong>
        <small className="text-(--muted)">
          Lumina + tiến trình con · máy dùng {mb(snap.machineMemoryUsed)} / {mb(snap.machineMemoryTotal)}
        </small>
        <Bar value={memPct} label="RAM của Lumina so với toàn máy" />
        <small className="text-(--muted)">
          {pct(memPct)} RAM của máy (riêng app: {mb(snap.appMemory)})
        </small>
        <Spark values={mem} label="RAM của Lumina trong khoảng 60 giây gần nhất" color="#235fc7" />
      </div>
      <div className="grid gap-2 rounded-[10px] border border-(--border) bg-(--surface) p-4 shadow-(--shadow)">
        <h2 className={H2}>CPU {cpuHigh && <Warn>Đang cao trong thời gian dài</Warn>}</h2>
        <strong className="text-[28px]">{snap.cpuReady ? pct(snap.totalCpu) : 'Đang đo…'}</strong>
        <small className="text-(--muted)">
          Lumina + tiến trình con · toàn máy {snap.cpuReady ? pct(snap.machineCpu) : '…'} · {snap.cpuCores} nhân
        </small>
        <Bar value={snap.cpuReady ? snap.totalCpu : 0} label="CPU của Lumina so với toàn máy" />
        <small className="text-(--muted)">Tính theo tổng sức xử lý của máy (100% = mọi nhân)</small>
        <Spark values={cpu} label="CPU của Lumina trong khoảng 60 giây gần nhất" color="#12b76a" />
      </div>
    </section>
  );
}
