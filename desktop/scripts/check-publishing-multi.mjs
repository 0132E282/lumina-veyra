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
  await page.goto(url);
  await page.getByRole('button', { name: /Thêm bài|Tạo bài đầu tiên/ }).first().click();
  const content = page.getByPlaceholder('Viết nội dung của bạn…');
  await content.fill('Bài nhiều nơi');
  const tab = (name) => page.getByRole('tab', { name }).click();
  await tab(/^Page/);
  await page.getByRole('checkbox', { name: 'Một', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Hai', exact: true }).check();
  await tab(/^Facebook/);
  await page.getByRole('checkbox', { name: 'An', exact: true }).check();
  await tab(/^LinkedIn/);
  await page.getByRole('checkbox', { name: /LinkedIn/ }).check();

  // Huỷ hộp xác nhận thì không gửi gì; hộp xác nhận liệt kê đủ từng nơi.
  async function confirm(button, answer) {
    await button.click();
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Đồng ý' }) });
    const question = await dialog.innerText();
    await dialog.getByRole('button', { name: answer }).click();
    return question;
  }
  const publish = count => page.getByRole('button', { name: `Đăng ngay (${count})`, exact: true });
  let question = await confirm(publish(3), 'Hủy');
  for (const label of ['Page Một', 'Page Hai', 'Cá nhân An', 'LinkedIn']) assert.ok(question.includes(label), label);
  assert.equal(await page.evaluate(() => window.submits.length), 0);

  await confirm(publish(3), 'Đồng ý');
  const results = page.getByRole('region', { name: 'Lịch sử đăng và hẹn giờ' });
  await results.getByText('Không đăng được').waitFor();
  assert.equal(await results.getByText('Đã đăng', { exact: true }).count(), 1);
  assert.equal(await results.getByText('Chưa rõ kết quả').count(), 1);
  assert.equal(await results.getByText('Tự đăng', { exact: true }).count(), 1);
  const [first] = await page.evaluate(() => window.submits);
  assert.equal(first.scheduledAt, null);
  assert.deepEqual(first.targets.map((t) => [t.kind, t.account, t.owner, t.pageName]), [
    ['page', '1', '', null], ['page', '2', '', null], ['profile', 'one', '100', null], ['manual', '', '', null],
  ]);
  assert.equal(await page.evaluate(() => window.submits.length), 1);

  // Kết quả chưa rõ chỉ được mở lại khi người dùng xác nhận.
  await confirm(results.getByRole('button', { name: 'Đã kiểm tra: chưa đăng' }), 'Đồng ý');
  await page.waitForFunction(() => window.calls.some((call) => call.command === 'publishing_acknowledge'));

  // Có ảnh: Page gửi tự động, tài khoản cá nhân chuyển sang tự đăng.
  await page.getByLabel('Hình ảnh', { exact: true }).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('png') });
  await page.getByRole('button', { name: 'Sao chép và mở Facebook: An' }).waitFor();
  await tab(/^Page/);
  await page.getByRole('checkbox', { name: 'Hai', exact: true }).uncheck();
  await confirm(publish(1), 'Đồng ý');
  await page.waitForFunction(() => window.submits.length === 2);
  const second = await page.evaluate(() => window.submits[1]);
  assert.deepEqual(second.targets.map((t) => t.kind), ['page', 'manual', 'manual']);
  assert.equal(second.media.length, 1);
  assert.equal(second.media[0].blob.length, 64);
  assert.equal(await page.evaluate(() => window.uploads.length), 1);

  // Hẹn giờ: cá nhân vào hàng chờ của Lumina.
  await page.getByRole('button', { name: 'Xóa ảnh a.png' }).click();
  await page.getByRole('button', { name: 'Đặt lịch', exact: true }).click();
  const schedule = page.getByRole('dialog', { name: 'Đặt lịch đăng' });
  await schedule.getByRole('button', { name: 'Sáng mai 09:00' }).click();
  question = await confirm(schedule.getByRole('button', { name: 'Đặt lịch (2)', exact: true }), 'Đồng ý');
  await results.getByText('Đã hẹn (Lumina)').waitFor();
  assert.ok(question.includes('Lumina giữ lịch') && question.includes('Facebook giữ lịch'));
  assert.ok((await page.evaluate(() => window.submits[2].scheduledAt)) > Date.now() / 1000);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  // Bài mới không mang theo lựa chọn tài khoản; lịch sử vẫn hiện và lọc được theo tài khoản.
  await page.getByRole('region', { name: 'Lịch sử đăng và hẹn giờ' }).waitFor();
  assert.equal(await page.getByRole('article', { name: 'Lượt đăng' }).count(), 3);
  await page.getByLabel('Lọc theo tài khoản').selectOption('page:2');
  assert.equal(await page.getByRole('article', { name: 'Lượt đăng' }).count(), 1);
  await page.getByRole('button', { name: 'Danh sách' }).click();
  await page.getByRole('button', { name: 'Thêm bài' }).click();
  assert.equal(await page.getByRole('checkbox', { name: 'An', exact: true }).isChecked(), false);
  await tab(/^Page/);
  assert.equal(await page.getByRole('checkbox', { name: 'Một', exact: true }).isChecked(), false);
  assert.deepEqual(errors, []);
  console.log('PASS: multi-destination confirm, per-destination results, media staging, manual handoff, schedule, history filter, narrow layout');
} finally { await browser?.close(); server.kill(); }
