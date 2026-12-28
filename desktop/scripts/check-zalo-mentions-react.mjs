import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15319', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i=0;i<60;i++) { try { if ((await fetch('http://127.0.0.1:15319/scripts/fixtures/zalo-mentions/')).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:15319/scripts/fixtures/zalo-mentions/');
  const tag = page.getByRole('button', { name: 'Thông tin @Đàm Dũng' });
  await tag.hover();
  assert.match(await page.getByRole('tooltip').innerText(), /Đàm Dũng \(tài khoản 111\)/);
  await tag.focus(); await tag.press('Escape');
  assert.equal(await page.getByRole('tooltip').count(), 0);
  await page.getByText('account', {exact:true}).click();
  await tag.focus();
  assert.match(await page.getByRole('tooltip').innerText(), /Đàm Dũng \(tài khoản 222\)/);
  await page.getByRole('button', {name: 'Thông tin @Đỗ Vũ Thành Nhân'}).focus();
  await page.getByRole('tooltip').filter({ hasText: 'Chưa có thông tin hồ sơ' }).waitFor();
  await page.getByText('cache', {exact:true}).click();
  assert.equal(await page.getByRole('button', {name:/Thông tin @/}).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Mention hover, keyboard, ID-scoped profiles and missing cached metadata passed');
} finally { await browser?.close(); server.kill(); }
