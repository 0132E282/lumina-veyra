import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { appConfig } from '../src/shared/config.ts';

const token = randomBytes(32).toString('hex');
const endpoint = 'http://127.0.0.1:39997';
const commands = [];
const server = await createServer({ logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });

async function service(route) {
  const request = route.request();
  const headers = { 'Access-Control-Allow-Origin': new URL(origin).origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  if (request.headers().authorization !== 'Bearer ' + token) return route.fulfill({ status: 401, headers });
  if (new URL(request.url()).pathname === appConfig.routes.events) {
    await new Promise(resolve => setTimeout(resolve, 150));
    return route.fulfill({ json: { events: [], latest: 0, lost: false }, headers }).catch(() => {});
  }
  const input = request.postDataJSON();
  commands.push(input.command);
  const data = { app_ping: { appVersion: 'fixture', platform: 'test' }, identity_status: { configured: false, user: null } };
  return route.fulfill({ json: { requestId: input.requestId, schemaVersion: 1, data: data[input.command] ?? null }, headers });
}

async function openGate(path) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = { invoke: async () => null, transformCallback: () => 0, unregisterCallback: () => {} };
  });
  await page.route(endpoint + '/**', service);
  await page.goto(new URL(path, origin).href);
  await page.getByRole('heading', { name: 'Kết nối Lumina CLI' }).waitFor();
  return page;
}

async function signIn(page, secret) {
  await page.getByLabel('Cổng trên 127.0.0.1').fill('39997');
  await page.getByLabel('Token phiên CLI').fill(secret);
  await page.getByRole('button', { name: 'Kết nối', exact: true }).click();
}

try {
  const page = await openGate('/');
  const chat = await openGate('/ai-chat.html');
  assert.deepEqual(commands, []);
  await signIn(page, '0'.repeat(64));
  await page.getByRole('alert').filter({ hasText: 'Không kết nối được' }).waitFor();
  assert.deepEqual(commands, []);
  await signIn(page, token);
  const disconnect = page.getByRole('button', { name: 'Ngắt kết nối CLI · 39997' });
  await disconnect.waitFor();
  await page.getByText(/Chưa cấu hình đăng nhập Google/).waitFor();
  assert.equal(commands[0], 'app_ping');
  assert.ok(commands.includes('identity_status'));
  const retained = await page.evaluate(() => [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.body.innerText]);
  assert.ok(retained.every(value => !value.includes(token)));
  await disconnect.click();
  await page.getByRole('heading', { name: 'Kết nối Lumina CLI' }).waitFor();
  assert.equal(await page.getByLabel('Token phiên CLI').inputValue(), '');
  await chat.close();
  console.log('PASS: main and AI windows wait for explicit attach, authenticate before identity, clear credentials on disconnect');
} finally {
  await browser.close();
  await server.close();
}
