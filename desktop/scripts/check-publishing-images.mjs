import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';

const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15363', '--strictPort'], {
  stdio: 'ignore',
});
let browser;
try {
  const url = 'http://127.0.0.1:15363/scripts/fixtures/publishing-images/';
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await stubCli(page);
  await page.goto(url);
  assert.equal(await page.getByRole('region', { name: 'Xem trước bản nháp' }).count(), 0);
  await page.getByPlaceholder('Viết nội dung của bạn…').fill('Nội dung để xem trước');
  const account = page.getByLabel('Tài khoản Facebook');
  await account.locator('option', { hasText: 'Tài khoản hai' }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('button', { name: 'Đăng nhập Facebook qua Playwright' }).isDisabled(), true);
  assert.equal(await account.locator('option', { hasText: 'Đã ngắt kết nối' }).count(), 0);
  await account.selectOption('two');
  assert.equal(await page.getByRole('button', { name: 'Đăng bài', exact: true }).isDisabled(), false);
  await page.getByRole('button', { name: 'Đăng nhập Facebook qua Playwright' }).click();
  assert.deepEqual(await page.evaluate(() => window.lastLogin), { slot: 'two' });
  assert.equal(await page.getByText('Chọn hình ảnh').count(), 1);
  const input = page.getByLabel('Hình ảnh', { exact: true });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  );
  await input.setInputFiles([
    { name: 'một.png', mimeType: 'image/png', buffer: png },
    { name: 'hai.png', mimeType: 'image/png', buffer: png },
  ]);
  await page.getByRole('img', { name: 'Xem trước một.png' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Đăng bài', exact: true }).isDisabled(), true);
  assert.equal(await page.getByRole('img', { name: /^Xem trước/ }).count(), 2);
  await page.getByLabel('Video', { exact: true }).evaluate((input) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['fixture'], 'clip.mp4', { type: 'video/mp4' }));
    input.parentElement.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
  });
  await page.getByLabel('Xem trước video clip.mp4').waitFor();
  await page.getByRole('button', { name: 'Bài thứ hai' }).click();
  assert.equal(await page.getByRole('img', { name: /^Xem trước/ }).count(), 0);
  assert.equal(await page.getByLabel('Xem trước video clip.mp4').count(), 0);
  assert.equal(await account.inputValue(), '');
  await page.getByRole('button', { name: 'Bài đầu' }).click();
  assert.equal(await account.inputValue(), 'two');
  await page.getByRole('img', { name: 'Xem trước một.png' }).waitFor();
  await page.getByLabel('Xem trước video clip.mp4').waitFor();
  assert.equal(await page.getByRole('img', { name: /^Xem trước/ }).count(), 2);
  await page.getByRole('button', { name: 'Xóa ảnh một.png' }).click();
  await page.getByRole('img', { name: 'Xem trước hai.png' }).waitFor();
  assert.equal(await page.getByRole('img', { name: /^Xem trước/ }).count(), 1);
  await page.getByLabel('Facebook Page').check();
  const pageSelect = page.getByLabel('Page Facebook');
  await pageSelect.locator('option', { hasText: 'Page hai' }).waitFor({ state: 'attached' });
  await pageSelect.selectOption('2');
  assert.equal(await page.getByText('Chưa hỗ trợ gửi ảnh lên Page.', { exact: false }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Đăng lên Page' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Xóa ảnh hai.png' }).click();
  assert.equal(await page.getByText('Chưa hỗ trợ gửi video lên Page.', { exact: false }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Đăng lên Page' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Xóa video clip.mp4' }).click();
  assert.equal(await page.getByLabel('Xem trước video clip.mp4').count(), 0);
  await page.getByPlaceholder('Viết nội dung của bạn…').fill('Ý tưởng cho bài viết');
  await page.getByRole('button', { name: 'Nhờ AI soạn bài' }).click();
  assert.equal(await page.evaluate(() => window.askedAi), 0);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Đăng lên Page' }).click();
  await page.getByText('Facebook đã nhận bài đăng: test-post').waitFor();
  assert.deepEqual(await page.evaluate(() => window.lastPublish), { pageId: '2', message: 'Ý tưởng cho bài viết', scheduledAt: null });
  await page.getByLabel('Đăng theo thời gian').check();
  const dateInput = page.getByLabel('Ngày và giờ đăng');
  const localTime = (offset) => {
    const date = new Date(Date.now() + offset);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
    return local.toISOString().slice(0, 16);
  };
  await dateInput.fill(localTime(5 * 60_000));
  await page.getByRole('button', { name: 'Lên lịch trên Page' }).click();
  assert.equal(await page.getByText('Chọn thời gian cách hiện tại từ 10 phút đến 75 ngày.').isVisible(), true);
  const due = localTime(2 * 60 * 60_000);
  await dateInput.fill(due);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Lên lịch trên Page' }).click();
  await page.getByText('Facebook đã xác nhận lịch đăng lúc', { exact: false }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.lastPublish), { pageId: '2', message: 'Ý tưởng cho bài viết', scheduledAt: Math.floor(new Date(due).getTime() / 1000) });
  assert.equal(await page.getByRole('button', { name: 'Lên lịch trên Page' }).isDisabled(), true);
  await page.getByPlaceholder('Viết nội dung của bạn…').fill('Bài viết khác');
  await page.evaluate(() => { window.publishFailure = true; });
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Lên lịch trên Page' }).click();
  await page.getByText('Facebook đã nhận bài, nhưng chưa xác minh được lịch.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Lên lịch trên Page' }).isDisabled(), true);
  await page.locator('input[type=radio][value=linkedin]').check();
  const linkedIn = page.getByLabel('Tài khoản LinkedIn');
  await linkedIn.locator('option', { hasText: 'LinkedIn hai' }).waitFor({ state: 'attached' });
  await linkedIn.selectOption('li2');
  assert.equal(await linkedIn.inputValue(), 'li2');
  assert.equal(await page.getByText('chưa gắn với phiên trình duyệt', { exact: false }).isVisible(), true);
  await page.getByRole('button', { name: 'Bài thứ hai' }).click();
  await page.locator('input[type=radio][value=linkedin]').check();
  assert.equal(await page.getByLabel('Tài khoản LinkedIn').inputValue(), '');
  await page.getByRole('button', { name: 'Bài đầu' }).click();
  assert.equal(await page.getByLabel('Tài khoản LinkedIn').inputValue(), 'li2');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const postPage = await browser.newPage();
  await stubCli(postPage);
  await postPage.goto(url);
  await postPage.getByPlaceholder('Viết nội dung của bạn…').fill('Bài viết kiểm thử');
  const profileSelect = postPage.getByLabel('Tài khoản Facebook');
  await profileSelect.locator('option', { hasText: 'Tài khoản hai' }).waitFor({ state: 'attached' });
  await profileSelect.selectOption('two');
  await postPage.getByRole('button', { name: 'Đăng bài', exact: true }).click();
  assert.deepEqual(await postPage.evaluate(() => window.lastPersonalPost), { slot: 'two', message: 'Bài viết kiểm thử' });
  assert.equal(await postPage.getByRole('button', { name: 'Đang xử lý…' }).isDisabled(), true);
  await postPage.close();
  const reviewPage = await browser.newPage();
  await stubCli(reviewPage);
  await reviewPage.goto(url);
  await reviewPage.getByPlaceholder('Viết nội dung của bạn…').fill('Bài cần kiểm tra');
  const reviewProfile = reviewPage.getByLabel('Tài khoản Facebook');
  await reviewProfile.locator('option', { hasText: 'Tài khoản hai' }).waitFor({ state: 'attached' });
  await reviewProfile.selectOption('two');
  await reviewPage.evaluate(() => { window.personalDuplicate = true; });
  await reviewPage.getByRole('button', { name: 'Đăng bài', exact: true }).click();
  const retry = reviewPage.getByRole('button', { name: 'Tôi đã kiểm tra Facebook · Cho phép thử lại' });
  await retry.waitFor();
  reviewPage.once('dialog', dialog => dialog.dismiss());
  await retry.click();
  assert.equal(await reviewPage.evaluate(() => Object.hasOwn(window, 'lastPersonalAck')), false);
  reviewPage.once('dialog', dialog => dialog.accept());
  await retry.click();
  await reviewPage.getByText('Đã cho phép thử lại. Bài chưa được gửi lại.').waitFor();
  assert.deepEqual(await reviewPage.evaluate(() => window.lastPersonalAck), { slot: 'two', message: 'Bài cần kiểm tra' });
  await reviewPage.close();
  console.log('PASS: image selection, preview, per-draft retention, account-scoped personal post, media safety and narrow layout');
} finally {
  await browser?.close();
  server.kill();
}
