import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15331', '--strictPort'], {
  stdio: 'ignore',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:15331/scripts/fixtures/channel-order/')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
  await page.goto('http://127.0.0.1:15331/scripts/fixtures/channel-order/');
  const order = () =>
    page
      .locator('[data-channel-order-id]')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-channel-order-id')));
  assert.deepEqual(await order(), ['discord', 'messenger', 'zalo', 'mail', 'telegram']);
  const target = page.locator('[data-channel-order-id="zalo"] [data-channel-order-row]');
  const rect = await target.boundingBox();
  await page
    .getByRole('button', { name: 'Sắp xếp Discord' })
    .dragTo(target, { targetPosition: { x: 20, y: rect.height - 3 } });
  assert.deepEqual(await order(), ['messenger', 'zalo', 'discord', 'mail', 'telegram']);
  assert.equal(await page.getByRole('button', { name: 'Discord', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByText('Danh sách tài khoản Discord').waitFor();
  await page.getByRole('button', { name: 'Sắp xếp Discord' }).focus();
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await order(), ['messenger', 'discord', 'zalo', 'mail', 'telegram']);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Sắp xếp Discord');
  await page.getByRole('button', { name: 'Sắp xếp Mail' }).click();
  await page.getByRole('group', { name: 'Di chuyển Mail' }).getByRole('button', { name: 'Di chuyển lên' }).click();
  assert.deepEqual(await order(), ['messenger', 'discord', 'mail', 'zalo', 'telegram']);
  await page.reload();
  assert.deepEqual(await order(), ['messenger', 'discord', 'mail', 'zalo', 'telegram']);
  await page.screenshot({path: '.agents/storage/inbox-channel-order/reordered.png'});
  await page.getByRole('button', { name: 'Thêm kênh thử' }).click();
  assert.equal((await order()).at(-1), 'newchannel');
  await page.getByRole('button', { name: 'Sắp xếp Kênh mới' }).focus();
  await page.keyboard.press('ArrowUp');
  assert.deepEqual((await order()).slice(-2), ['newchannel', 'telegram']);
  await page.evaluate(() =>
    localStorage.setItem('inbox-channel-order-v1', JSON.stringify(['future', 'zalo', 'zalo', null, 'bad value'])),
  );
  await page.reload();
  assert.deepEqual(await order(), ['zalo', 'discord', 'messenger', 'mail', 'telegram']);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('inbox-channel-order-v1'))[0]), 'future');
  await page.setViewportSize({ width: 390, height: 600 });
  await page.getByRole('button', { name: 'Sắp xếp Zalo' }).click();
  await page.getByRole('group', { name: 'Di chuyển Zalo' }).getByRole('button', { name: 'Di chuyển xuống' }).click();
  assert.deepEqual((await order()).slice(0, 2), ['discord', 'zalo']);
  const touchContext = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 600 },
  });
  const touchPage = await touchContext.newPage();
  await touchPage.goto('http://127.0.0.1:15331/scripts/fixtures/channel-order/');
  await touchPage.getByRole('button', { name: 'Sắp xếp Discord' }).tap();
  await touchPage
    .getByRole('group', { name: 'Di chuyển Discord' })
    .getByRole('button', { name: 'Di chuyển xuống' })
    .tap();
  assert.deepEqual(
    (
      await touchPage
        .locator('[data-channel-order-id]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-channel-order-id')))
    ).slice(0, 2),
    ['messenger', 'discord'],
  );
  await touchContext.close();
  console.log('Channel order: drag, keyboard, touch menu, persistence and new/unknown channels passed');
} finally {
  await browser?.close();
  server.kill();
}
