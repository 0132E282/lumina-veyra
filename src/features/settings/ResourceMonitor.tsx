import { invoke, isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import '@/features/settings/resource-monitor.css';

type Child = { pid: number; label: string; kind: string; cpu: number; memory: number; runSecs: number; stoppable: boolean };
type Snapshot = {
  appPid: number; appMemory: number; appCpu: number; totalMemory: number; totalCpu: number;
  machineMemoryTotal: number; machineMemoryUsed: number; machineCpu: number; cpuCores: number; cpuReady: boolean; children: Child[];
};

const POLL_MS = 2000;
const HISTORY = 30; // 30 mẫu x 2 giây = ~60 giây
const WARN_BYTES = 1.5 * 1024 ** 3;

const mb = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
const pct = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)}%`;
function duration(secs: number) {
  if (secs < 60) return `${secs} giây`;
  if (secs < 3600) return `${Math.floor(secs / 60)} phút ${secs % 60} giây`;
  return `${Math.floor(secs / 3600)} giờ ${Math.floor((secs % 3600) / 60)} phút`;
}

function Bar({ value, label }: { value: number; label: string }) {
  const v = Math.max(0, Math.min(100, value));
  return <div className="rm-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)}><span style={{ width: `${v}%` }} /></div>;
}

function Spark({ values, label, color }: { values: number[]; label: string; color: string }) {
  const w = 240, h = 48, max = Math.max(...values, 1);
  const step = w / (HISTORY - 1), offset = (HISTORY - values.length) * step;
  const points = values.map((v, i) => `${(offset + i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(' ');
  return <svg className="rm-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
    {values.length > 1 && <polyline points={points} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />}
  </svg>;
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
      const next = await invoke<Snapshot>('resources_snapshot');
      setSnap(next); setError('');
      setMem(h => [...h, next.totalMemory].slice(-HISTORY));
      if (next.cpuReady) setCpu(h => [...h, next.totalCpu].slice(-HISTORY));
    } catch (e) {
      setError(typeof e === 'string' ? e : 'Không đọc được tài nguyên từ hệ điều hành.');
    } finally { inflight.current = false; }
  }, []);

  // Chỉ đọc khi mục đang hiển thị (component được mount) và cửa sổ không bị ẩn.
  useEffect(() => {
    if (!supported) return;
    let timer: number | undefined;
    const start = () => { if (timer === undefined && !document.hidden) { void load(); timer = window.setInterval(() => void load(), POLL_MS); } };
    const stop = () => { if (timer !== undefined) { window.clearInterval(timer); timer = undefined; } };
    const visibility = () => document.hidden ? stop() : start();
    document.addEventListener('visibilitychange', visibility);
    start();
    return () => { document.removeEventListener('visibilitychange', visibility); stop(); };
  }, [load, supported]);

  useEffect(() => {
    const d = dialog.current;
    if (confirm && d && !d.open) d.showModal();
    if (!confirm && d?.open) d.close();
  }, [confirm]);

  const stopProcess = async () => {
    if (!confirm) return;
    setBusy(true);
    try { await invoke('resources_stop', { pid: confirm.pid }); setNotice(`Đã gửi yêu cầu dừng ${confirm.label}.`); }
    catch (e) { setNotice(typeof e === 'string' ? e : 'Không dừng được tiến trình.'); }
    finally { setBusy(false); setConfirm(null); void load(); }
  };

  const warn = snap !== null && snap.totalMemory > WARN_BYTES;
  // CPU "duy trì cao": 10 mẫu liên tiếp (~20 giây) từ 60% trở lên. Chỉ là nhãn thông tin.
  const cpuHigh = cpu.length >= 10 && cpu.slice(-10).every(v => v >= 60);
  const memPct = snap && snap.machineMemoryTotal ? snap.totalMemory / snap.machineMemoryTotal * 100 : 0;

  return <div className="resource-monitor">
    <h1 id="account-title">Tài nguyên</h1>
    <p className="rm-note">Xem Lumina đang dùng bao nhiêu RAM và CPU. Số liệu do hệ điều hành cung cấp, chỉ hiển thị trên máy này và không gửi đi đâu. Chỉ gồm Lumina và tiến trình do Lumina khởi chạy, không liệt kê ứng dụng khác của máy.</p>
    {!supported && <p className="rm-empty">Theo dõi tài nguyên chỉ có trong ứng dụng máy tính Lumina.</p>}
    {supported && error && <p role="alert" className="rm-error">{error}</p>}
    {supported && !snap && !error && <p className="rm-empty" role="status">Đang đọc dữ liệu…</p>}
    {snap && <>
      <section className="rm-cards" aria-label="Tổng quan">
        <div className="rm-card">
          <h2>RAM {warn && <span className="rm-warn" title="Chỉ là thông tin, Lumina không tự dừng gì.">Đang dùng khá nhiều</span>}</h2>
          <strong className="rm-big">{mb(snap.totalMemory)}</strong>
          <small>Lumina + tiến trình con · máy dùng {mb(snap.machineMemoryUsed)} / {mb(snap.machineMemoryTotal)}</small>
          <Bar value={memPct} label="RAM của Lumina so với toàn máy" />
          <small>{pct(memPct)} RAM của máy (riêng app: {mb(snap.appMemory)})</small>
          <Spark values={mem} label="RAM của Lumina trong khoảng 60 giây gần nhất" color="#235fc7" />
        </div>
        <div className="rm-card">
          <h2>CPU {cpuHigh && <span className="rm-warn" title="Chỉ là thông tin, Lumina không tự dừng gì.">Đang cao trong thời gian dài</span>}</h2>
          <strong className="rm-big">{snap.cpuReady ? pct(snap.totalCpu) : 'Đang đo…'}</strong>
          <small>Lumina + tiến trình con · toàn máy {snap.cpuReady ? pct(snap.machineCpu) : '…'} · {snap.cpuCores} nhân</small>
          <Bar value={snap.cpuReady ? snap.totalCpu : 0} label="CPU của Lumina so với toàn máy" />
          <small>Tính theo tổng sức xử lý của máy (100% = mọi nhân)</small>
          <Spark values={cpu} label="CPU của Lumina trong khoảng 60 giây gần nhất" color="#344a3b" />
        </div>
      </section>
      <section aria-label="Tiến trình con">
        <h2>Tiến trình do Lumina khởi chạy</h2>
        {notice && <p role="status" className="rm-notice">{notice}</p>}
        {snap.children.length === 0 ? <p className="rm-empty">Hiện chưa có tiến trình con nào. Agent và MCP sẽ hiện ở đây khi đang chạy.</p> :
          <div className="rm-table-wrap"><table className="rm-table">
            <thead><tr><th>Tên</th><th>PID</th><th>CPU</th><th>RAM</th><th>Chạy được</th><th><span className="sr-only">Thao tác</span></th></tr></thead>
            <tbody>{snap.children.map(c => <tr key={c.pid}>
              <td>{c.label}</td><td>{c.pid}</td><td>{snap.cpuReady ? pct(c.cpu) : '…'}</td><td>{mb(c.memory)}</td><td>{duration(c.runSecs)}</td>
              <td>{c.stoppable && <button type="button" className="chat-secondary-button" onClick={() => { setNotice(''); setConfirm(c); }}>Dừng</button>}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>
    </>}
    <dialog ref={dialog} className="key-dialog" onCancel={() => setConfirm(null)} onClose={() => setConfirm(null)}>
      <h2>Dừng tiến trình?</h2>
      {confirm && <p>{confirm.label} (PID {confirm.pid}) sẽ bị dừng ngay.{' '}
        {confirm.kind === 'agent' ? 'Câu trả lời đang chạy của agent sẽ bị hủy và công việc dang dở không được lưu.' : 'Agent đang dùng tiến trình này có thể báo lỗi hoặc mất kết nối công cụ.'}</p>}
      <div className="rm-actions">
        <button type="button" className="button" onClick={() => setConfirm(null)} disabled={busy}>Hủy</button>
        <button type="button" className="button button-primary" onClick={() => void stopProcess()} disabled={busy}>{busy ? 'Đang dừng…' : 'Dừng'}</button>
      </div>
    </dialog>
  </div>;
}
