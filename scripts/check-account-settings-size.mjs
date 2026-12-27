import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15354','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:15354/scripts/fixtures/account-settings/')).ok) break;}catch{} await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 for(const viewport of [{width:1200,height:550},{width:800,height:550},{width:390,height:550}]) {
  const page=await browser.newPage({viewport});
  await page.goto('http://127.0.0.1:15354/scripts/fixtures/account-settings/');
  await page.getByRole('button',{name:'Cài đặt cho Facebook thử nghiệm'}).click();
  const dialog=page.getByRole('dialog',{name:'Cài đặt tài khoản'});
  await page.waitForTimeout(250);
  const box=await dialog.boundingBox();
  if(process.env.BASELINE){await dialog.evaluate(element=>{element.scrollTop=170}); await page.waitForTimeout(250); await page.screenshot({path:'.agents/storage/account-settings-size/before.png'});break}
  assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=viewport.width && box.y+box.height<=viewport.height);
  if(viewport.width===1200) assert.ok(box.width>=700);
  const body = dialog.locator('[data-account-settings-body]');
  const header = dialog.locator('header');
  const beforeHeader = await header.boundingBox();
  const dimensions = await body.evaluate(element => ({scroll:element.scrollHeight, height:element.clientHeight}));
  assert.ok(dimensions.scroll > dimensions.height);
  await body.evaluate(element => {element.scrollTop = 170});
  const afterHeader = await header.boundingBox();
  assert.equal(afterHeader.y, beforeHeader.y);
  const overlap = await page.evaluate(() => {
    const header = document.querySelector('dialog[open] header');
    const bounds = header.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.left + 10, bounds.bottom - 5);
    return header.contains(hit);
  });
  assert.equal(overlap,true);
  if(viewport.width===1200) { await page.waitForTimeout(250); await page.screenshot({path:'.agents/storage/account-settings-size/after.png'}); }
  await page.getByRole('button',{name:'Đóng'}).click();
  assert.equal(await dialog.isVisible(),false);
  await page.getByRole('button',{name:'Cài đặt cho Facebook thử nghiệm'}).click();
  assert.equal(await body.evaluate(element=>element.scrollTop),0);
  await page.close();
 }
 if(!process.env.BASELINE) console.log('PASS: desktop/mobile bounds, fixed header, clipped scrolling, close and reset');
} finally {await browser?.close();server.kill()}
