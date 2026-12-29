import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15327', '--strictPort'], {
  stdio: 'ignore',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:15327/scripts/fixtures/telegram/')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
  await stubCli(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:15327/scripts/fixtures/telegram/');
  await page.getByText('Chưa có tài khoản Telegram').waitFor();
  assert.equal(await page.getByLabel('API ID').count(), 0, 'credentials are not inline');
  assert.equal(await page.getByRole('button', { name: /Đồng bộ/ }).count(), 0, 'no unsupported sync action');
  await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
  await page.getByLabel('API ID').fill('123');
  await page.getByLabel('API hash').fill('a'.repeat(32));
  await page.getByLabel('Số điện thoại quốc tế').fill('+84123456789');
  await page.getByRole('button', { name: 'Kết nối', exact: true }).click();
  const slot = await page.evaluate(() => window.calls.find((x) => x.cmd === 'telegram_open')?.args.slot);
  assert.ok(slot);
  assert.equal(
    (await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_request'))).length,
    0,
    'no inbox request until connected',
  );
  await page.evaluate((slot) => window.emitTelegram(slot, { event: 'auth_prompt', kind: 'code' }), slot);
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).first().click();
  await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
  await page.getByText('Đang kết nối… Đóng cửa sổ sẽ không dừng yêu cầu.').waitFor();
  await page.getByLabel('Mã xác nhận Telegram').fill('12345');
  await page.getByRole('button', { name: 'Xác nhận' }).click();
  assert.equal(await page.evaluate(() => window.calls.some((x) => x.cmd === 'telegram_auth_input')), true);
  await page.evaluate(
    (slot) => window.emitTelegram(slot, { event: 'connected', profile: { name: 'Cá nhân A' } }),
    slot,
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).first().click();
  await page.getByText('Cá nhân A').waitFor();
  await page.getByText('Cá nhân · Đã kết nối').waitFor();
  await page.getByText('Nhóm kiểm thử').waitFor();
  await page.getByText('Nhóm kiểm thử').click();
  await page.getByText('Tin nhắn thử').waitFor();
  await page.getByRole('button', { name: 'AI thử' }).click();
  assert.equal(
    await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_request' && x.args.op === 'send').length),
    0,
    'AI cannot send',
  );
  await page.getByRole('button', { name: 'Gửi thử' }).click();
  assert.equal(
    await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_request' && x.args.op === 'send').length),
    1,
  );
  await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
  await page.getByLabel('Loại tài khoản').selectOption('bot');
  await page.getByLabel('Bot token').fill('123:' + 'x'.repeat(25));
  await page.getByRole('button', { name: 'Kết nối', exact: true }).click();
  const botSlot = await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_open').at(-1).args.slot);
  assert.notEqual(botSlot, slot);
  await page.evaluate((slot) => window.emitTelegram(slot, { event: 'connected', profile: { name: 'Bot B' } }), botSlot);
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).first().click();
  await page.getByText('Bot B').waitFor();
  await page.getByText('Bot · Đã kết nối').waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.screenshot({path:'.agents/storage/telegram-account-manager/accounts.png'});
  await page.getByText('Nhóm bot').waitFor();
  await page.getByText('Nhóm bot').click();
  await page.getByText('Tin nhắn bot').waitFor();
  await page.getByText('Nhóm kiểm thử').click();
  await page.evaluate(() => (window.delaySend = true));
  await page.getByRole('button', { name: 'Gửi thử' }).click();
  await page.getByText('Nhóm bot').click();
  assert.equal(await page.locator('[data-open]').textContent(), botSlot);
  await page.evaluate(() => {
    window.delaySend = false;
    window.resolveSend();
  });
  await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-open]').textContent(), botSlot, 'finishing old send must not switch account');
  await page.getByRole('button', { name: 'Gửi bot' }).click();
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((x) => x.cmd === 'telegram_request' && x.args.op === 'send').at(-1).args.slot,
    ),
    botSlot,
    'send remains within bot account even with same thread ID',
  );
  const oldAttempt = await page.evaluate(
    (slot) => window.calls.find((x) => x.cmd === 'telegram_open' && x.args.slot === slot).args.attempt,
    slot,
  );
  await page.evaluate((slot) => window.emitTelegram(slot, { event: 'stopped' }), slot);
  await page.getByRole('button', { name: 'Đăng nhập lại' }).click();
  const newAttempt = await page.evaluate(
    (slot) => window.calls.filter((x) => x.cmd === 'telegram_open' && x.args.slot === slot).at(-1).args.attempt,
    slot,
  );
  assert.notEqual(newAttempt, oldAttempt);
  await page.getByRole('dialog').getByText('Đang kết nối… Đóng cửa sổ sẽ không dừng yêu cầu.').waitFor();
  const closeCount = await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_close').length);
  await page.evaluate(
    ({ slot, oldAttempt }) => window.emitTelegram(slot, { event: 'error', message: 'stale' }, oldAttempt),
    { slot, oldAttempt },
  );
  assert.equal(
    await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_close').length),
    closeCount,
    'stale event cannot close replacement session',
  );
  assert.equal(await page.getByText('stale').count(), 0);

  assert.equal(
    await page.evaluate(
      (slot) => window.calls.filter((x) => x.cmd === 'telegram_open' && x.args.slot === slot).at(-1).args.restore,
      slot,
    ),
    true,
  );
  await page.evaluate(
    (slot) => window.emitTelegram(slot, { event: 'connected', profile: { name: 'Cá nhân A' } }),
    slot,
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).first().click();
  await page.getByText('Cá nhân · Đã kết nối').waitFor();
  await page.getByText('Bot B').locator('xpath=ancestor::article').getByRole('button', { name: 'Đăng xuất' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await page.waitForFunction(() => window.calls.some((call) => call.cmd === 'telegram_forget'));
  assert.equal(
    await page.evaluate(() => window.calls.filter((x) => x.cmd === 'telegram_forget').at(-1).args.slot),
    botSlot,
    'remove targets only selected bot',
  );
  await page.getByText('Cá nhân A').waitFor();

  await page.setViewportSize({ width: 390, height: 700 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('Telegram UI: login prompt, scoped inbox, manual send and AI guard passed');
} finally {
  await browser?.close();
  server.kill();
}
