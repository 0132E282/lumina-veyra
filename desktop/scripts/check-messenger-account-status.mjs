import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15352', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:15352/scripts/fixtures/messenger-account-status/')).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage();
  await stubCli(page);
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => console.error(error));
  await page.goto('http://127.0.0.1:15352/scripts/fixtures/messenger-account-status/');
  await page.getByText('Chưa có tài khoản Messenger cá nhân.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('article', { name: /Messenger cá nhân/ }).count(), 0);
  await page.evaluate(() => window.setTestProfiles([{ slot:'pending', id:'123', name:'Đã xác nhận', connected:true }]));
  await page.getByRole('article', { name:'Messenger cá nhân Đã xác nhận' }).waitFor();
  await page.evaluate(() => window.setTestProfiles([{ slot:'pending', id:'123', name:'Đã xác nhận', connected:false }]));
  await page.getByRole('article', { name:'Messenger cá nhân Đã xác nhận' }).waitFor({ state:'detached' });
  await page.getByText('Đã xác nhận · Cần mở lại hoặc đăng nhập').waitFor();
  await page.getByRole('button', { name:'Đăng nhập lại' }).click();
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.command === 'open_messenger_personal').at(-1).args), { slot:'pending' });
  await page.evaluate(() => window.setTestProfiles([{ slot:'restored', name:'', connected:false, previouslySignedIn:true }]));
  await page.getByText('Hồ sơ Facebook restored · Cần mở lại hoặc đăng nhập').waitFor();
  await page.getByRole('button', { name:'Đăng nhập lại' }).click();
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.command === 'open_messenger_personal').at(-1).args), { slot:'restored' });
  assert.equal(await page.getByRole('button', { name:'Kết nối Page' }).count(), 0);
  await page.getByRole('button', { name:'Thêm Messenger' }).click();
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.command === 'open_messenger_personal').at(-1).args), { slot:null });
  console.log('PASS: pending hidden, confirmed shown, expired reconnect uses same slot, new Messenger login remains separate');
} finally { await browser?.close(); server.kill(); }
