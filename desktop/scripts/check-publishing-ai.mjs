import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15364', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15364/scripts/fixtures/publishing-ai/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage();
  await page.goto(url);
  await page.getByRole('button', { name: 'Đóng Agent' }).click();
  await page.getByRole('button', { name: 'Mở Bài 1' }).click();
  await page.getByRole('button', { name: 'Nhờ AI soạn bài' }).click();
  await page.getByLabel('Nhắn tin cho Agent').waitFor();
  assert.equal(await page.getByLabel('Quy trình soạn bài AI').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.agentRequest)), false);
  await page.getByRole('button', { name: 'Áp dụng nội dung thử' }).click();
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(), 'Gợi ý từ AI');
  await page.getByRole('button', { name: /Danh sách/ }).click();
  await page.getByRole('button', { name: 'Thêm bài' }).click();
  await page.getByText('Bài 2', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Áp dụng nội dung thử' }).click();
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(), 'Gợi ý từ AI');
  await page.getByRole('button', { name: /Danh sách/ }).click();
  await page.getByRole('button', { name: 'Mở Bài 1' }).click();
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(), 'Gợi ý từ AI');
  console.log('PASS: Agent opens without automatic request or wizard, draft actions remain available');
} finally { await browser?.close(); server.kill(); }
