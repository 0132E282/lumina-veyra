import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server = spawn('./node_modules/.bin/vite', ['--host','127.0.0.1','--port','15349','--strictPort'], {stdio:'ignore'});
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:15349/scripts/fixtures/ai-draft/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage({viewport:{width:1200,height:850}}); page.setDefaultTimeout(5000);
 let mode='failure'; let release;
 await page.route('https://generativelanguage.googleapis.com/**',async route=>{
   if(mode==='failure') return route.fulfill({status:503,body:'unavailable'});
   if(mode==='delayed') await new Promise(resolve=>{release=resolve});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({steps:[{type:'model_output',content:[{type:'text',text:'Phản hồi thử'}]}]})});
 });
 await page.goto('http://127.0.0.1:15349/scripts/fixtures/ai-draft/');
 const draft=page.getByRole('textbox',{name:'Tin nhắn',exact:true});
 await draft.fill('Bản nháp trang chủ');
 await page.getByRole('button',{name:'Chuyển màn'}).click();
 await page.getByRole('button',{name:'Chuyển màn'}).click();
 assert.equal(await draft.inputValue(),'Bản nháp trang chủ');
 await page.getByTitle('Hội thoại A', {exact:true}).click();
 assert.equal(await draft.inputValue(),''); await draft.fill('Nháp riêng A');
 await page.getByTitle('Hội thoại B', {exact:true}).click();
 assert.equal(await draft.inputValue(),''); await draft.fill('Nháp riêng B');
 await page.getByTitle('Hội thoại A', {exact:true}).click();
 assert.equal(await draft.inputValue(),'Nháp riêng A');
 await page.getByRole('button',{name:'Chuyển màn'}).click(); await page.getByRole('button',{name:'Chuyển màn'}).click();
 assert.equal(await draft.inputValue(),'Nháp riêng A');
 await page.getByRole('button',{name:'Cuộc trò chuyện mới'}).click();
 assert.equal(await draft.inputValue(),'Bản nháp trang chủ');
 const storage=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));
 assert.ok(!storage.includes('Bản nháp trang chủ') && !storage.includes('Nháp riêng A') && !storage.includes('Nháp riêng B'));
 await page.getByRole('button',{name:'Gửi tin nhắn'}).click();
 await page.getByText(/Google từ chối yêu cầu/).waitFor();
 assert.equal(await draft.inputValue(),'Bản nháp trang chủ');
 mode='delayed'; await page.getByRole('button',{name:'Gửi tin nhắn'}).click();
 await page.waitForFunction(()=>document.body.textContent?.includes('Đang suy nghĩ'));
 await draft.fill('Văn bản sửa trong lúc chờ');
 while(!release) await delay(20); release();
 await page.getByText('Phản hồi thử').waitFor();
 assert.equal(await draft.inputValue(),'Văn bản sửa trong lúc chờ');
 mode='success'; await page.getByRole('button',{name:'Gửi tin nhắn'}).click();
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Tin nhắn"]')?.value==='');
 await page.screenshot({path:'.agents/storage/ai-draft/after.png'});
 console.log('PASS: navigation, per-chat isolation, failure retention, in-flight edits, successful clear, memory-only draft');
} finally {await browser?.close();server.kill()}
