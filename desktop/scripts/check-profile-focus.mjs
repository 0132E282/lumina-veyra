import {chromium} from 'playwright-core';import {spawn} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import assert from 'node:assert/strict';
import { stubCli } from './fixtures/telegram/cli-stub.mjs';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15332','--strictPort'],{stdio:'ignore'});let browser;
try{for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15332/scripts/fixtures/profile-focus/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage({viewport:{width:800,height:600}}); await stubCli(page);await page.goto('http://127.0.0.1:15332/scripts/fixtures/profile-focus/');
 await page.getByRole('button',{name:'Thêm tài khoản'}).click();const input=page.getByLabel('Tên hồ sơ');
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme);await input.click();
  assert.equal(await input.evaluate(el=>getComputedStyle(el.closest('label')).outlineStyle),'none',`${theme}: no label outline on click`);
  await page.getByRole('button',{name:'Hủy'}).focus();await page.keyboard.press('Tab');assert.equal(await input.evaluate(el=>document.activeElement===el),true);
  const focus=await input.evaluate(el=>({style:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.notEqual(focus.style,'none');assert.ok(focus.width>=2,`${theme}: input keyboard focus remains visible`);if(theme==='dark')await page.screenshot({path:'.agents/storage/instagram-profile-focus/keyboard.png'});
 }
 await page.getByLabel('Tùy chọn khác').focus();assert.notEqual(await page.locator('#check-label').evaluate(el=>getComputedStyle(el).outlineStyle),'none','control label keeps shared behavior');
 console.log('Instagram profile input: mouse/keyboard, dark/light and other control focus passed');
}finally{await browser?.close();server.kill()}
