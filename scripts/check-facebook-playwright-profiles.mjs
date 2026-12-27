import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const root = resolve('.agents/storage/facebook-playwright-profiles', randomUUID());
await mkdir(root, { recursive: true });
const server = createServer((_, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<title>fixture</title>'); });
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
const url = `http://127.0.0.1:${address.port}/`;
const open = name => chromium.launchPersistentContext(resolve(root, name), { channel: 'chrome', headless: true });
try {
  let first = await open('first');
  let page = first.pages()[0] || await first.newPage();
  await page.goto(url); await page.evaluate(() => localStorage.setItem('fixture', 'first-account'));
  await first.close();
  const second = await open('second');
  page = second.pages()[0] || await second.newPage();
  await page.goto(url); assert.equal(await page.evaluate(() => localStorage.getItem('fixture')), null);
  await second.close();
  first = await open('first');
  page = first.pages()[0] || await first.newPage();
  await page.goto(url); assert.equal(await page.evaluate(() => localStorage.getItem('fixture')), 'first-account');
  await first.close();
  console.log('PASS: separate persistent Chrome profiles retain only their own fixture state');
} finally { await new Promise(resolveClose => server.close(resolveClose)); await rm(root, { recursive: true, force: true }); }
