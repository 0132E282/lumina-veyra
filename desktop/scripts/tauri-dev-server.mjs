import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { identity, identityPath } from './tauri-dev-identity.mjs';

const port = Number(process.argv[2] || 5174);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Cổng dev không hợp lệ.');
const url = `http://127.0.0.1:${port}${identityPath}`;
async function probe() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1800), headers: { accept: 'application/json' } });
    if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) return false;
    return (await response.json()).identity === identity;
  } catch { return false; }
}
function available() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
if (await probe()) {
  console.log(`Dùng lại Vite của dự án tại cổng ${port}.`);
  // Keep this beforeDevCommand alive without owning or stopping the existing server.
  const timer = setInterval(() => {}, 60_000);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { clearInterval(timer); process.exit(0); });
} else if (!(await available())) {
  console.error(`Cổng ${port} đang được dùng bởi tiến trình khác hoặc server không phản hồi. Hãy kiểm tra cổng này; Lumina không tự dừng tiến trình đó.`);
  process.exitCode = 1;
} else {
  const child = spawn('npm', ['run', 'dev', '--', '--port', String(port)], { stdio: 'inherit', shell: process.platform === 'win32', detached: process.platform !== 'win32' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    try {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else if (child.pid) process.kill(-child.pid, signal);
    } catch (error) { if (error.code !== 'ESRCH') throw error; }
  });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
}
