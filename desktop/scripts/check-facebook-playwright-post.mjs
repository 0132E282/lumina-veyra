import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { publish } = createRequire(import.meta.url)('../../cli/workers/personal/facebook/composer.cjs');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  for (const variant of ['good', 'wrong-actor', 'missing-actor', 'ambiguous', 'dirty', 'disabled', 'missing-author', 'wrong-author']) {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.clicks = 0; });
    const actor = variant === 'missing-actor' ? '' : `,"ACCOUNT_ID":"${variant === 'wrong-actor' ? '999' : '123'}"`;
    const author = variant === 'missing-author' ? '' : `<a href="/profile.php?id=${variant === 'wrong-author' ? '999' : '123'}"><img alt="Ảnh đại diện của người dùng" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="/></a>`;
    const html = `<main>${author}<script>/* CurrentUserInitialData {"USER_ID":"123"${actor}} */</script><div role="textbox" contenteditable="true" style="height:40px">${variant === 'dirty' ? 'existing' : ''}</div>${variant === 'ambiguous' ? '<div role="textbox" contenteditable="true" style="height:40px"></div>' : ''}<button ${variant === 'disabled' ? 'disabled' : ''} onclick="window.clicks++">Đăng</button></main>`;
    await page.route('https://www.facebook.com/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    const result = await publish(page, '123', 'Xin chào');
    assert.equal(result.state, variant === 'good' ? 'unknown' : 'failed', variant);
    assert.equal(await page.evaluate(() => window.clicks), variant === 'good' ? 1 : 0, variant);
    await page.close();
  }
  console.log('PASS: Playwright posts once only after identity checks; mismatch, ambiguous, prefilled and disabled cases stop');
} finally { await browser.close(); }
