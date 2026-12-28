import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';

const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15362', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15362/scripts/fixtures/facebook-groups-handoff/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await stubCli(page);
  await page.goto(url);
  const list = page.getByLabel('Danh sách nhóm');
  await page.getByRole('checkbox', { name: 'Nhóm Một' }).waitFor();
  const account = page.getByLabel('Tài khoản Facebook');
  assert.deepEqual(await account.evaluate((el) => ({ height: el.getBoundingClientRect().height, appearance: getComputedStyle(el).appearance })), { height: 40, appearance: 'none' });
  await account.focus();
  assert.equal(await account.evaluate((el) => document.activeElement === el), true);
  assert.equal(await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight <= 256), true);
  assert.equal(await page.getByLabel('Tìm nhóm').evaluate((el) => el.getBoundingClientRect().height >= 40), true);
  await page.getByRole('checkbox', { name: 'Nhóm Một' }).check();
  await page.getByRole('checkbox', { name: 'Nhóm Khác' }).check();
  assert.equal(await page.getByRole('button', { name: 'Mở nhóm' }).count(), 2);
  await page.getByLabel('Tìm nhóm').fill('khác');
  assert.equal(await page.getByRole('checkbox').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Mở nhóm' }).count(), 2);
  await page.getByLabel('Tìm nhóm').fill('không có nhóm này');
  assert.equal(await page.getByText('Không tìm thấy nhóm phù hợp.').isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Mở nhóm' }).count(), 2);
  await page.getByLabel('Tìm nhóm').fill('khác');
  await page.getByRole('button', { name: 'Mở nhóm' }).first().click();
  assert.deepEqual(await page.evaluate(() => window.lastOpen), { slot: 'one', destination: 'group:101' });
  await page.getByLabel('Tài khoản Facebook').selectOption('two');
  await page.getByLabel('Tìm nhóm').fill('');
  await page.getByRole('checkbox', { name: 'Nhóm Hai' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Mở nhóm' }).count(), 0);
  await page.getByRole('checkbox', { name: 'Nhóm Hai' }).check();
  await page.getByRole('button', { name: 'Mở nhóm' }).click();
  assert.deepEqual(await page.evaluate(() => window.lastOpen), { slot: 'two', destination: 'group:201' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS: group selection, account isolation, opening, narrow layout');
} finally { await browser?.close(); server.kill(); }
