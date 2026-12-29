import { spawn } from 'node:child_process';
import { copyFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const root = resolve('.agents/storage/facebook-playwright-worker', randomUUID());
const core = resolve(root, 'fake-playwright.cjs');
await mkdir(root, { recursive: true });
await writeFile(core, `const { EventEmitter } = require('node:events'); module.exports = { chromium: { async launchPersistentContext(profile, options) { if (options.channel !== 'chrome' || options.headless !== false || !profile) throw Error('options'); const context = new EventEmitter(); context.pages = () => [{ goto: async () => {}, locator: () => { throw Error('stop'); } }]; context.close = async () => {}; setTimeout(() => context.emit('close'), 30); return context; } } };`);
const bundledWorker = resolve(root, 'worker.cjs');
await copyFile('../cli/workers/personal/facebook/dist/worker.cjs', bundledWorker);
async function run(input, worker = bundledWorker) {
  const child = spawn(process.execPath, [worker], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.setEncoding('utf8'); child.stderr.on('data', chunk => { err += chunk; });
  child.stdin.end(`${JSON.stringify(input)}\n`);
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  assert.equal(code, 0); assert.equal(err, ''); return JSON.parse(out.trim());
}
try {
  assert.deepEqual(await run({ action: 'login', profile: resolve(root, 'profile-one'), core }), { state: 'ready' });
  assert.deepEqual(await run({ action: 'login', profile: resolve(root, 'source-profile'), core }, '../cli/workers/personal/facebook/worker.cjs'), { state: 'ready' });
  assert.deepEqual(await run({ action: 'post', profile: resolve(root, 'profile-two'), core, owner: '123', text: 'fixture' }), { state: 'failed' });
  assert.deepEqual(await run({ action: 'other', profile: root, core }), { state: 'failed' });
  console.log('PASS: worker login handoff and fail-closed post protocol using fake Playwright');
} finally { await rm(root, { recursive: true, force: true }); }
