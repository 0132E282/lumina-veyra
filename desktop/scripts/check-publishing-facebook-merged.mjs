import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';

const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15374', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15374/scripts/fixtures/publishing-facebook-merged/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await stubCli(page);
  await page.goto(url);
  assert.equal(await page.getByRole('radio', { name: 'Facebook', exact: true }).count(), 1);
  assert.equal(await page.getByRole('radio', { name: 'Nhóm Facebook' }).count(), 0);
  await page.getByLabel('Tài khoản Facebook').selectOption('one');
  await page.getByRole('checkbox', { name: 'Chuẩn bị đăng vào nhóm Facebook' }).check();
  await page.getByRole('checkbox', { name: 'Nhóm Một' }).check();
  await page.getByRole('checkbox', { name: 'Chuẩn bị đăng vào nhóm Facebook' }).uncheck();
  await page.getByRole('checkbox', { name: 'Chuẩn bị đăng vào nhóm Facebook' }).check();
  assert.equal(await page.getByRole('checkbox', { name: 'Nhóm Một' }).isChecked(), true);
  await page.getByRole('button', { name: 'Mở nhóm' }).click();
  assert.deepEqual(await page.evaluate(() => window.lastOpen), { slot: 'one', destination: 'group:101' });
  await page.getByRole('button', { name: 'Nháp hai cũ' }).click();
  assert.equal(await page.getByRole('radio', { name: 'Facebook', exact: true }).isChecked(), true);
  assert.equal(await page.getByLabel('Tài khoản Facebook').inputValue(), 'two');
  await page.getByRole('checkbox', { name: 'Nhóm Hai' }).check();
  await page.getByRole('button', { name: 'Nháp một' }).click();
  assert.equal(await page.getByLabel('Tài khoản Facebook').inputValue(), 'one');
  await page.getByRole('checkbox', { name: 'Nhóm Một' }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Nhóm Một' }).isChecked(), true);
  await page.getByLabel('Tài khoản Facebook').selectOption('two');
  await page.getByRole('checkbox', { name: 'Nhóm Hai' }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Nhóm Hai' }).isChecked(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS: merged Facebook destination, shared account, group selection per draft, legacy group and account isolation');
} finally { await browser?.close(); server.kill(); }
