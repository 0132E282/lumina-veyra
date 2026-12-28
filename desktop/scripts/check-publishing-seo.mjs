import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15372', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  const url = 'http://127.0.0.1:15372/scripts/fixtures/publishing-seo/';
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({viewport:{width:1400,height:800}});
  const requests = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const payload = route.request().postDataJSON(); requests.push(payload.input);
    const result = requests.length === 1 ? '1. Ý tưởng thương hiệu\n2. Ý tưởng trải nghiệm' : requests.length === 2 ? 'Dàn ý SEO: Tiêu đề, H2, H3' : 'Bài viết hoàn chỉnh';
    await route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},json:{steps:[{type:'model_output',content:[{type:'text',text:result}]}]}});
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Mở Bài 1'}).click();
  await page.getByRole('button',{name:'Nhờ AI soạn bài'}).click();
  await page.getByRole('button',{name:'Viết bài',exact:true}).click();
  assert.match(await page.getByRole('status').last().innerText(),/Nhập nội dung/);
  assert.equal(requests.length,0);
  await page.getByPlaceholder('Viết nội dung của bạn…').fill('Thiết kế website dành cho cửa hàng nhỏ');
  await page.getByRole('button',{name:'Viết bài',exact:true}).click();
  try { await page.getByRole('button',{name:'Ý tưởng trải nghiệm',exact:true}).waitFor({timeout:5000}); } catch (e) { console.log('REQUESTS', requests.length, 'BODY', (await page.locator('body').innerText()).slice(-2000)); throw e; }
  assert.equal(requests.length,1); assert.match(requests[0],/Thiết kế website dành cho cửa hàng nhỏ/);
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(),'Thiết kế website dành cho cửa hàng nhỏ');
  await page.getByRole('button',{name:'Ý tưởng trải nghiệm',exact:true}).click();
  await page.getByText('Dàn ý SEO: Tiêu đề, H2, H3').waitFor();
  assert.equal(requests.length,2); assert.match(requests[1],/Ý tưởng trải nghiệm/); assert.match(requests[1],/Thiết kế website dành cho cửa hàng nhỏ/);
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(),'Thiết kế website dành cho cửa hàng nhỏ');
  assert.equal(requests.length,2);
  await page.getByRole('button',{name:'Duyệt dàn ý và viết bài'}).click();
  await page.getByRole('complementary',{name:'Agent theo ngữ cảnh'}).getByText('Bài viết hoàn chỉnh').waitFor();
  assert.equal(requests.length,3); assert.match(requests[2],/Dàn ý SEO: Tiêu đề, H2, H3/);
  await page.waitForFunction(() => document.querySelector('textarea[placeholder="Viết nội dung của bạn…"]')?.value === 'Bài viết hoàn chỉnh');
  await page.getByRole('button',{name:/Danh sách/}).click(); await page.getByRole('button',{name:'Thêm bài'}).click();
  await page.getByText('Bài 2',{exact:true}).waitFor();
  assert.equal(await page.getByText('Dàn ý SEO: Tiêu đề, H2, H3').count(),0);
  assert.equal(await page.getByPlaceholder('Viết nội dung của bạn…').inputValue(),'');
  const isolated = await browser.newContext({ viewport: { width: 1400, height: 800 } });
  const race = await isolated.newPage();
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let started; const received = new Promise((resolve) => { started = resolve; });
  await race.route('https://generativelanguage.googleapis.com/**', async (route) => {
    started(); await gate;
    await route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},json:{steps:[{type:'model_output',content:[{type:'text',text:'1. Ý tưởng bản đầu\n2. Ý tưởng khác'}]}]}});
  });
  await race.goto(url); await race.getByRole('button',{name:'Mở Bài 1'}).click();
  await race.getByPlaceholder('Viết nội dung của bạn…').fill('Dữ liệu bài đầu');
  await race.getByRole('button',{name:'Viết bài',exact:true}).click(); await received;
  await race.getByRole('button',{name:/Danh sách/}).click(); await race.getByRole('button',{name:'Thêm bài'}).click();
  await race.getByText('Bài 2',{exact:true}).waitFor(); release();
  await race.waitForTimeout(500);
  assert.equal(await race.getByText('Ý tưởng bản đầu').count(),0);
  assert.equal(await race.getByPlaceholder('Viết nội dung của bạn…').inputValue(),'');
  await race.getByRole('button',{name:/Danh sách/}).click(); await race.getByRole('button',{name:'Mở Bài 1'}).click();
  await race.getByRole('button',{name:'Ý tưởng bản đầu',exact:true}).waitFor();
  assert.equal(await race.getByPlaceholder('Viết nội dung của bạn…').inputValue(),'Dữ liệu bài đầu');
  await isolated.close();
  for (const mode of ['edit', 'switch']) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 800 } });
    const testPage = await context.newPage();
    let releaseFinal; const finalGate = new Promise((resolve) => { releaseFinal = resolve; });
    let startFinal; const finalStarted = new Promise((resolve) => { startFinal = resolve; });
    let count = 0;
    await testPage.route('https://generativelanguage.googleapis.com/**', async (route) => {
      count++;
      if (count === 3) { startFinal(); await finalGate; }
      const result = count === 1 ? '1. Ý tưởng một\n2. Ý tưởng hai' : count === 2 ? 'Dàn ý đã duyệt' : 'Bài AI hoàn chỉnh';
      await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: { steps: [{ type: 'model_output', content: [{ type: 'text', text: result }] }] } });
    });
    await testPage.goto(url);
    await testPage.getByRole('button', { name: 'Mở Bài 1' }).click();
    const editor = testPage.getByPlaceholder('Viết nội dung của bạn…');
    await editor.fill('Nội dung ban đầu');
    await testPage.getByRole('button', { name: 'Viết bài', exact: true }).click();
    await testPage.getByRole('button', { name: 'Ý tưởng một', exact: true }).click();
    await testPage.getByRole('button', { name: 'Duyệt dàn ý và viết bài' }).click();
    await finalStarted;
    if (mode === 'edit') await editor.fill('Tôi đã chỉnh sửa');
    else {
      await testPage.getByRole('button', { name: /Danh sách/ }).click();
      await testPage.getByRole('button', { name: 'Thêm bài' }).click();
      await testPage.getByText('Bài 2', { exact: true }).waitFor();
      await editor.fill('Bài khác');
    }
    releaseFinal();
    await testPage.waitForTimeout(500);
    if (mode === 'edit') {
      assert.equal(await editor.inputValue(), 'Tôi đã chỉnh sửa');
      assert.match(await testPage.getByRole('alert').last().innerText(), /đã thay đổi/);
      await testPage.getByRole('button', { name: 'Thay nội dung Bài 1' }).last().click();
      assert.equal(await editor.inputValue(), 'Bài AI hoàn chỉnh');
    } else {
      assert.equal(await editor.inputValue(), 'Bài khác');
      await testPage.getByRole('button', { name: /Danh sách/ }).click();
      await testPage.getByRole('button', { name: 'Mở Bài 1' }).click();
      assert.equal(await editor.inputValue(), 'Bài AI hoàn chỉnh');
    }
    await context.close();
  }
  console.log('PASS: ideas from draft, selected idea requests SEO outline, automatic final draft, conflict protection and draft isolation');
} finally { await browser?.close(); server.kill(); }
