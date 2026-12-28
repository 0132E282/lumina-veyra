import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';

const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15391', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15391/scripts/fixtures/publishing-multi/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await stubCli(page);
  // Tải tệp lên CLI cũng được giả lập.
  await page.route((u) => u.pathname === '/src/features/ai/luminaCli.ts', (route) => route.fulfill({ contentType: 'text/javascript', body:
    `export const requestLuminaCli = (command, input) => window.__TAURI_INTERNALS__.invoke(command, input);
     export const pollLuminaEvents = () => new Promise(() => {});
     export const uploadLuminaBlob = async (project, name) => { (window.uploads ||= []).push([project, name]); };
     export const downloadLuminaBlob = async () => new ArrayBuffer(0);` }));
  await page.goto(url);
  await page.getByRole('button', { name: /Thêm bài|Tạo bài đầu tiên/ }).first().click();
  const content = page.getByPlaceholder('Viết nội dung của bạn…');
  await content.fill('Bài nhiều nơi');
  await page.getByRole('checkbox', { name: 'Page: Một' }).check();
  await page.getByRole('checkbox', { name: 'Page: Hai' }).check();
  await page.getByRole('checkbox', { name: 'Cá nhân: An' }).check();
  await page.getByLabel('Đăng bằng Trang của An').fill('Web WL');
  await page.getByRole('checkbox', { name: /LinkedIn/ }).check();

  // Huỷ hộp xác nhận thì không gửi gì; hộp xác nhận liệt kê đủ từng nơi.
  let question = '';
  page.once('dialog', (dialog) => { question = dialog.message(); void dialog.dismiss(); });
  await page.getByRole('button', { name: 'Đăng 3 nơi' }).click();
  for (const label of ['Page Một', 'Page Hai', 'Trang Web WL (qua An)', 'LinkedIn']) assert.ok(question.includes(label), label);
  assert.equal(await page.evaluate(() => window.submits.length), 0);

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Đăng 3 nơi' }).click();
  const results = page.getByRole('region', { name: 'Kết quả đăng' });
  await results.getByText('Không đăng được').waitFor();
  assert.equal(await results.getByText('Đã đăng', { exact: true }).count(), 1);
  assert.equal(await results.getByText('Chưa rõ kết quả').count(), 1);
  assert.equal(await results.getByText('Tự đăng', { exact: true }).count(), 1);
  const [first] = await page.evaluate(() => window.submits);
  assert.equal(first.scheduledAt, null);
  assert.deepEqual(first.targets.map((t) => [t.kind, t.account, t.owner, t.pageName]), [
    ['page', '1', '', null], ['page', '2', '', null], ['profile', 'one', '100', 'Web WL'], ['manual', '', '', null],
  ]);
  assert.equal(await page.evaluate(() => window.submits.length), 1);

  // Kết quả chưa rõ chỉ được mở lại khi người dùng xác nhận.
  page.once('dialog', (dialog) => dialog.accept());
  await results.getByRole('button', { name: 'Đã kiểm tra: chưa đăng' }).click();
  await page.waitForFunction(() => window.calls.some((call) => call.command === 'publishing_acknowledge'));

  // Có ảnh: Page gửi tự động, tài khoản cá nhân chuyển sang tự đăng.
  await page.getByLabel('Hình ảnh', { exact: true }).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('png') });
  await page.getByRole('button', { name: 'Sao chép và mở Facebook: An' }).waitFor();
  await page.getByRole('checkbox', { name: 'Page: Hai' }).uncheck();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Đăng 1 nơi' }).click();
  await page.waitForFunction(() => window.submits.length === 2);
  const second = await page.evaluate(() => window.submits[1]);
  assert.deepEqual(second.targets.map((t) => t.kind), ['page', 'manual', 'manual']);
  assert.equal(second.media.length, 1);
  assert.equal(second.media[0].blob.length, 64);
  assert.equal(await page.evaluate(() => window.uploads.length), 1);

  // Hẹn giờ: cá nhân vào hàng chờ của Lumina.
  await page.getByRole('button', { name: 'Xóa ảnh a.png' }).click();
  await page.getByLabel('Hẹn giờ', { exact: true }).check();
  const date = new Date(Date.now() + 2 * 3_600_000);
  await page.getByLabel('Ngày và giờ đăng').fill(new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  page.once('dialog', (dialog) => { question = dialog.message(); void dialog.accept(); });
  await page.getByRole('button', { name: 'Hẹn giờ 2 nơi' }).click();
  await results.getByText('Đã hẹn (Lumina)').waitFor();
  assert.ok(question.includes('Lumina giữ lịch') && question.includes('Facebook giữ lịch'));
  assert.ok((await page.evaluate(() => window.submits[2].scheduledAt)) > Date.now() / 1000);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  // Bài mới không mang theo lựa chọn tài khoản; lịch sử vẫn hiện và lọc được theo tài khoản.
  await page.getByRole('button', { name: 'Danh sách' }).click();
  await page.getByRole('region', { name: 'Lịch sử đăng và hẹn giờ' }).waitFor();
  assert.equal(await page.getByRole('article', { name: 'Lượt đăng' }).count(), 3);
  await page.getByLabel('Lọc theo tài khoản').selectOption('page:2');
  assert.equal(await page.getByRole('article', { name: 'Lượt đăng' }).count(), 1);
  await page.getByRole('button', { name: 'Thêm bài' }).click();
  assert.equal(await page.getByRole('checkbox', { name: 'Page: Một' }).isChecked(), false);
  assert.equal(await page.getByRole('checkbox', { name: 'Cá nhân: An' }).isChecked(), false);
  assert.deepEqual(errors, []);
  console.log('PASS: multi-destination confirm, per-destination results, media staging, manual handoff, schedule, history filter, narrow layout');
} finally { await browser?.close(); server.kill(); }
