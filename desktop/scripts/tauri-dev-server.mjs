import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  return new Promise((done, reject) => {
    const server = createServer();
    server.once('error', error => error.code === 'EADDRINUSE' ? done(false) : reject(error));
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
  });
}
// Chạy kèm CLI để app tự kết nối; CLI ghi phiên ra tệp và app đọc từ đó. Không in token ra terminal.
function startCli() {
  const manifest = fileURLToPath(new URL('../../cli/Cargo.toml', import.meta.url));
  // Sàn mua sắm mở bằng lumina-browser; `tauri dev` build nó trong target của app, không nằm cạnh CLI.
  const target = process.env.CARGO_TARGET_DIR || fileURLToPath(new URL('../src-tauri/target', import.meta.url));
  const browser = resolve(target, 'debug', process.platform === 'win32' ? 'lumina-browser.exe' : 'lumina-browser');
  const env = { LUMINA_BROWSER_BINARY: browser, ...process.env };
  const cli = spawn('cargo', ['run', '--quiet', '--manifest-path', manifest, '--bin', 'lumina', '--', 'serve-http'], { stdio: ['ignore', 'ignore', 'inherit'], env });
  cli.on('error', error => console.error(`Không chạy được Lumina CLI: ${error.message}`));
  process.on('exit', () => cli.kill());
  return cli;
}
if (await probe()) {
  console.log(`Dùng lại Vite của dự án tại cổng ${port}.`);
  // Keep this beforeDevCommand alive without owning or stopping the existing server.
  const timer = setInterval(() => {}, 60_000);
  startCli();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { clearInterval(timer); process.exit(0); });
} else if (!(await available())) {
  console.error(`Cổng ${port} đang được dùng bởi tiến trình khác hoặc server không phản hồi. Hãy kiểm tra cổng này; Lumina không tự dừng tiến trình đó.`);
  process.exitCode = 1;
} else {
  const child = spawn('npm', ['run', 'dev', '--', '--port', String(port)], { stdio: 'inherit', shell: process.platform === 'win32', detached: process.platform !== 'win32' });
  const cli = startCli();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    cli.kill(signal);
    try {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else if (child.pid) process.kill(-child.pid, signal);
    } catch (error) { if (error.code !== 'ESRCH') throw error; }
  });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', (code, signal) => { cli.kill(); process.exitCode = code ?? (signal ? 1 : 0); });
}
