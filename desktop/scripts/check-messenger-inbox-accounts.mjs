import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15354', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i=0;i<100;i++) { try { if ((await fetch('http://127.0.0.1:15354/scripts/fixtures/messenger-inbox-accounts/')).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  const page=await browser.newPage(); await stubCli(page);
  await page.goto('http://127.0.0.1:15354/scripts/fixtures/messenger-inbox-accounts/');
  await page.getByText('First', {exact:true}).waitFor({timeout:5000});
  await page.getByText('Second', {exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText('Offline',{exact:true}).count(),0);
  assert.equal(await page.getByTestId('status').innerText(),'connected');
  await page.goto('http://127.0.0.1:15354/scripts/fixtures/messenger-inbox-accounts/?stale=1');
  await page.waitForFunction(() => document.body.dataset.staleFetched === 'true');
  await page.getByText('First', {exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText('Stale',{exact:true}).count(),0);
  assert.equal(await page.getByText('Old thread',{exact:true}).count(),0);
  console.log('PASS: connected accounts remain visible with unavailable or empty thread list; disconnected hidden');
} finally { await browser?.close(); server.kill(); }
