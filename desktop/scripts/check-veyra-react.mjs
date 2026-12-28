import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15317', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch('http://127.0.0.1:15317/scripts/fixtures/veyra/')).ok) break; } catch {}
    await delay(100);
  }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/src/features/agent/suggestReplies.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
    export function askModel() { throw new Error('unexpected AI call'); }
    export function aiSourceLabel() { return 'AI test'; }
    export function suggestReplies(request, signal, reply, context) {
      window.requests ??= []; window.requests.push({request, signal, context: context?.id});
      return new Promise((resolve) => { window.resolveRequest = resolve; });
    }
  ` }));
  const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error(error); }); page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); }); page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:15317/scripts/fixtures/veyra/');
  const input = page.locator('#message');
  await page.getByLabel('Chọn emoji').click();
  await page.getByRole('dialog', { name: 'Biểu cảm' }).waitFor();
  await input.fill('@veyra gợi ý tin nhắn yêu em');
  assert.equal(await page.getByRole('dialog', { name: 'Biểu cảm' }).count(), 0, 'opening Veyra must close the manually opened picker');
  assert.equal(await page.getByLabel('Chọn emoji').isDisabled(), true, 'picker must not reopen over Veyra');
  await input.fill('yêu em');
  assert.equal(await page.getByLabel('Chọn emoji').isEnabled(), true);
  assert.equal(await page.locator('[data-media-hints]').count(), 1, 'normal chat should show matching media');
  await page.getByText('channel', { exact: true }).click();
  assert.equal(await page.locator('[data-media-hints]').count(), 1, 'ordinary chat should show media on Messenger');
  await input.fill('@veyra gợi ý tin nhắn yêu em');
  assert.equal(await page.locator('[data-media-hints]').count(), 0, 'AI command should hide media on Messenger');
  await page.getByText('channel', { exact: true }).click();
  await input.fill('@veyra gợi ý tin nhắn');
  await page.getByText(/Veyra tự tạo phương án sau 2 giây/).waitFor();
  await delay(2200);
  assert.equal(await page.evaluate(() => window.requests?.length || 0), 0, 'empty command must not call AI');
  await input.fill('@veyra gợi ý tin nhắn yêu em');
  await page.getByText(/Ngừng gõ 2 giây/).waitFor();
  assert.equal(await page.locator('[data-media-hints]').count(), 0, 'AI commands must not show media suggestions');
  await delay(2300);
  assert.equal(await page.evaluate(() => window.requests?.length || 0), 1, 'typed message should trigger AI');
  assert.equal(await page.evaluate(() => window.requests[0].context), 'one');
  await page.evaluate(() => window.resolveRequest(['Yêu em', 'Anh yêu em']));
  await page.getByText('Anh yêu em', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-media-hints]').count(), 0, 'media must not cover AI options');
  assert.equal(await input.inputValue(), '@veyra gợi ý tin nhắn yêu em');
  await page.getByLabel('Đóng gợi ý').click();
  await input.fill('yêu em');
  assert.equal(await page.locator('[data-media-hints]').count(), 1, 'media hints return for ordinary chat after closing AI');
  await input.fill('@veyra gợi ý tin nhắn khác');
  await delay(2200);
  assert.equal(await page.evaluate(() => window.requests.length), 2);
  await page.getByText('switch', { exact: true }).click();
  assert.equal(await page.evaluate(() => window.requests[1].signal.aborted), true);
  await page.evaluate(() => window.resolveRequest(['stale one', 'stale two']));
  assert.equal(await page.getByText('stale one', { exact: true }).count(), 0);
  await page.getByText('context', { exact: true }).click();
  await input.fill('@veyra gợi ý tin nhắn nội dung mới');
  await page.getByText(/Chưa xác định hội thoại cho AI/).waitFor();
  await delay(2200);
  assert.equal(await page.evaluate(() => window.requests.length), 2, 'missing context must not call AI');
  await page.getByText('context', { exact: true }).click();
  await input.press('Enter');
  await delay(2200);
  assert.equal(await page.evaluate(() => window.requests.length), 3, 'Enter must cancel the pending timer');
  await page.getByLabel('Đóng gợi ý').click();
  await input.fill('yêu em');
  await page.getByLabel('Chọn emoji').click();
  await page.getByRole('dialog', { name: 'Biểu cảm' }).waitFor();
  await page.getByText('switch', { exact: true }).evaluate(button => button.click());
  assert.equal(await page.getByRole('dialog', { name: 'Biểu cảm' }).count(), 0, 'switching conversations closes the picker');
  await page.getByLabel('Chọn emoji').click();
  await page.getByRole('dialog', { name: 'Biểu cảm' }).waitFor();
  await input.press('Control+j');
  assert.equal(await page.getByRole('dialog', { name: 'Biểu cảm' }).count(), 0, 'AI shortcut closes the picker');
  assert.equal(await page.getByLabel('Chọn emoji').isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log('React composer: empty, debounce, options, draft, scope and stale result passed');
} finally { await browser?.close(); server.kill(); }
