import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15369', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15369/scripts/fixtures/publishing-agent-panel/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.goto(url);
  await page.getByLabel('Nhắn tin cho Agent').waitFor();
  await page.getByRole('button', { name: 'Thu gọn Agent' }).click();
  await page.getByRole('button', { name: 'Mở Bài 1' }).click();
  await page.getByRole('button', { name: 'Nhờ AI soạn bài' }).click();
  await page.getByLabel('Nhắn tin cho Agent').waitFor();
  assert.equal(await page.getByLabel('Quy trình soạn bài AI').count(), 0);
  assert.equal(await page.getByText('Soạn bài cùng AI').count(), 0);
  assert.equal(await page.getByLabel('Nhắn tin cho Agent').inputValue(), '');
  await page.getByRole('button', { name: 'Viết bài', exact: true }).click();
  assert.equal(await page.getByLabel('Nhắn tin cho Agent').inputValue(), '');
  await page.getByText('Nhập nội dung vào bản nháp trước khi gợi ý ý tưởng.').waitFor();
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(), '');
  await page.getByRole('button', { name: /Danh sách/ }).click();
  await page.getByLabel('Nhắn tin cho Agent').waitFor();
  console.log('PASS: Agent composer remains available; empty draft prompts for content without sending');
} finally { await browser?.close(); server.kill(); }
