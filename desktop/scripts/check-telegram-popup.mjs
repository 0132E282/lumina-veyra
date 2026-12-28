import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15329', '--strictPort'], {
  stdio: 'ignore',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:15329/scripts/fixtures/telegram/popup.html')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 500 } });
  await stubCli(page);
  await page.goto('http://127.0.0.1:15329/scripts/fixtures/telegram/popup.html');
  let dialog = page.getByRole('dialog', { name: 'Thêm tài khoản Telegram' });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('heading').count(), 1);
  assert.equal(await dialog.getByText('Tài khoản Telegram', { exact: true }).count(), 0);
  const checkLabel = async (name) => {
    const input = dialog.getByLabel(name);
    const style = await input.evaluate((el) => getComputedStyle(el.closest('label')).outlineStyle);
    assert.equal(style, 'none', `no outer label outline: ${name}`);
  };
  await dialog.getByLabel('Số điện thoại quốc tế').click();
  await checkLabel('Số điện thoại quốc tế');
  await dialog.getByLabel('API ID').focus();
  await page.keyboard.press('Tab');
  assert.equal(await dialog.getByLabel('API hash').evaluate((el) => el === document.activeElement), true);
  await checkLabel('API hash');
  const inputOutline = await dialog
    .getByLabel('API hash')
    .evaluate((el) => ({
      style: getComputedStyle(el).outlineStyle,
      width: parseFloat(getComputedStyle(el).outlineWidth),
    }));
  assert.notEqual(inputOutline.style, 'none');
  assert.ok(inputOutline.width >= 2, 'keyboard focus remains visible on input');
  await dialog.getByLabel('API ID').fill('123');
  await dialog.getByLabel('API hash').fill('a'.repeat(32));
  await dialog.getByLabel('Số điện thoại quốc tế').fill('+84123456789');
  assert.equal(await dialog.getByLabel('API hash').getAttribute('type'), 'password');
  await dialog.getByLabel('Số điện thoại quốc tế').press('Enter');
  let call = await page.evaluate(() => window.calls.find((x) => x.cmd === 'telegram_open'));
  assert.equal(call.args.kind, 'personal');
  assert.equal(call.args.phone, '+84123456789');
  await page.evaluate(
    ({ slot, attempt }) => window.emitTelegram(slot, attempt, { event: 'auth_prompt', kind: 'code' }),
    call.args,
  );
  await dialog.getByLabel('Mã xác nhận Telegram').fill('12345');
  await dialog.getByLabel('Mã xác nhận Telegram').press('Enter');
  assert.ok(await page.evaluate(() => window.calls.some((x) => x.cmd === 'telegram_auth_input')));
  await page.keyboard.press('Escape');
  await page.getByText('Đã đóng').waitFor();
  await page.reload();
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  dialog = page.getByRole('dialog', { name: 'Thêm tài khoản Telegram' });
  await dialog.getByLabel('Số điện thoại quốc tế').click();
  await checkLabel('Số điện thoại quốc tế');
  await dialog.getByLabel('Loại tài khoản').selectOption('bot');
  await dialog.getByLabel('Bot token').click();
  await checkLabel('Bot token');
  assert.equal(await dialog.getByLabel('Bot token').getAttribute('type'), 'password');
  assert.equal(await dialog.getByLabel('API hash').count(), 0);
  await dialog.getByLabel('Bot token').fill('123:' + 'x'.repeat(25));
  await dialog.getByRole('button', { name: 'Kết nối' }).click();
  call = await page.evaluate(() => window.calls.find((x) => x.cmd === 'telegram_open'));
  assert.equal(call.args.kind, 'bot');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: '.agents/storage/telegram-connect-popup/bot-dark.png' });
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await page.getByText('Đã đóng').waitFor();
  await page.evaluate(() => {
    const label = document.createElement('label');
    label.id = 'outside';
    label.innerHTML = '<span>Outside</span><input>';
    document.body.append(label);
    label.querySelector('input').focus();
  });
  assert.notEqual(
    await page.locator('#outside').evaluate((el) => getComputedStyle(el).outlineStyle),
    'none',
    'other forms keep original focus style',
  );
  console.log('Telegram popup: personal/bot, keyboard, dark/light and narrow viewport passed');
} finally {
  await browser?.close();
  server.kill();
}
