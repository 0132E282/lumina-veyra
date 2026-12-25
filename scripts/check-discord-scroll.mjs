import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15330', '--strictPort'], {
  stdio: 'ignore',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:15330/scripts/fixtures/discord-scroll/')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 1200, height: 450 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('http://127.0.0.1:15330/scripts/fixtures/discord-scroll/');
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 450 });
    const nav = page.getByRole('navigation', { name: 'Hội thoại Discord' });
    await nav.waitFor();
    assert.equal(await nav.getByText('Chung', { exact: true }).count(), 1);
    assert.equal(await nav.getByText('Khác', { exact: true }).count(), 1);
    const before = await nav.evaluate((e) => ({ h: e.clientHeight, sh: e.scrollHeight, top: e.scrollTop }));
    await nav.evaluate((e) => {
      e.scrollTop = e.scrollHeight;
    });
    const after = await nav.evaluate((e) => ({ h: e.clientHeight, sh: e.scrollHeight, top: e.scrollTop }));
    console.log(JSON.stringify({ width, before, after }));
    assert.ok(after.h < 430 && after.top > 0, `list must scroll at ${width}`);
    assert.ok(await nav.getByText('Kênh 60', { exact: true }).isVisible());
    await nav.evaluate((e) => {
      e.scrollTop = 0;
    });
    await nav.focus();
    await page.keyboard.press('End');
    await page.waitForTimeout(100);
    assert.ok((await nav.evaluate((e) => e.scrollTop)) > 0, 'keyboard can scroll the list');
    await nav.getByText('Kênh 60', { exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.lastOpen), { account: 'a', thread: '10059' });
  }
  await page.getByText('Đổi tài khoản').click();
  await page.getByText('B Kênh 01', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('navigation', { name: 'Hội thoại Discord' }).getByText('Kênh 60', { exact: true }).count(),
    0,
    'other account rows stay separate',
  );
  const nav = page.getByRole('navigation', { name: 'Hội thoại Discord' });
  assert.equal(await nav.evaluate((e) => e.scrollTop), 0, 'switching account resets scroll');
  await nav.evaluate((e) => {
    e.scrollTop = e.scrollHeight;
  });
  await page.screenshot({ path: '.agents/storage/discord-channel-scroll/bottom.png' });
  await nav.getByText('B Kênh 60', { exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.lastOpen), { account: 'b', thread: '10059' });
  console.log('Discord list: scroll, keyboard, categories and account isolation passed');
} finally {
  await browser?.close();
  server.kill();
}
