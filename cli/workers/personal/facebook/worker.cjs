'use strict';

const config = require('./config.cjs');
const readline = require('node:readline');
const { createRequire } = require('node:module');
const { publish } = require('./composer.cjs');
const req = createRequire(__filename);
const line = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
line.once('line', async (raw) => {
  line.close();
  let context;
  try {
    const input = JSON.parse(raw);
    if (!['login', 'post'].includes(input.action) || typeof input.profile !== 'string' || typeof input.core !== 'string') throw new Error('config');
    const { chromium } = req(input.core);
    context = await chromium.launchPersistentContext(input.profile, { channel: 'chrome', headless: false });
    const page = context.pages()[0] || await context.newPage();
    if (input.action === 'login') {
      await page.goto(config.home, { waitUntil: 'domcontentloaded', timeout: 30000 });
      console.log(JSON.stringify({ state: 'ready' }));
      await new Promise(resolve => context.once('close', resolve));
      return;
    }
    if (!/^\d{1,30}$/.test(input.owner) || typeof input.text !== 'string' || !input.text.trim() || input.text.length > config.maxPostUtf16) throw new Error('config');
    const result = await publish(page, input.owner, input.text);
    console.log(JSON.stringify(result));
  } catch { console.log(JSON.stringify({ state: 'failed' })); }
  finally { if (context) await context.close().catch(() => {}); }
});
