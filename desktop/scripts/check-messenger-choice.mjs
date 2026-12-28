import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15351', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:15351/scripts/fixtures/messenger-choice/')).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  for (const width of [390, 1200]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    await stubCli(page);
    await page.goto('http://127.0.0.1:15351/scripts/fixtures/messenger-choice/');
    await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
    assert.equal(await page.getByRole('button', { name: 'Facebook cá nhân' }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Facebook Page' }).count(), 1);
    assert.equal(await page.getByLabel('Page ID').count(), 0);
    await page.getByRole('button', { name: 'Đóng' }).click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
    await page.getByRole('button', { name: 'Facebook Page' }).click();
    assert.equal(await page.getByLabel('Page ID').count(), 1);
    assert.equal(await page.getByLabel('Page Access Token').count(), 1);
    await page.getByRole('button', { name: 'Đóng' }).click();
    await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
    await page.getByRole('button', { name: 'Facebook cá nhân' }).click();
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /Không mở được/);
    await page.close();
  }
  console.log('PASS: chooser, close, Page form, personal native error at mobile and desktop widths');
} finally { await browser?.close(); server.kill(); }
