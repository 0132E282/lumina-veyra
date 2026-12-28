import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15325','--strictPort'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15325/scripts/fixtures/chat-width/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage({viewport:{width:1200,height:700}});await page.goto('http://127.0.0.1:15325/scripts/fixtures/chat-width/');
 for(const width of [1200,700,390]){
  await page.setViewportSize({width,height:700});
  const values=await page.evaluate(()=>{const get=(id)=>{const row=document.querySelector(`[data-message-id="${id}"]`);const box=row.children[1];return {width:box.getBoundingClientRect().width,scroll:box.scrollWidth,client:box.clientWidth}};return {short:get('short'),long:get('long'),url:get('url'),scroll:document.documentElement.scrollWidth,viewport:innerWidth}});
  assert.ok(values.short.width<180,`short stays compact ${JSON.stringify(values)}`);
  if(width===1200)assert.ok(values.long.width>800,`long fills wide chat ${JSON.stringify(values)}`);
  assert.ok(values.scroll<=values.viewport,`no page overflow ${JSON.stringify(values)}`);
  assert.ok(values.url.scroll<=values.url.client+1,`long URL wraps ${JSON.stringify(values)}`);
 }
 await page.setViewportSize({width:390,height:700});await page.locator('[data-wrap]').evaluate(e=>e.classList.add('chat-dock-window'));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'dock does not overflow');
 console.log('Chat width: long and short text, long URL, wide/mobile/dock passed');
}finally{await browser?.close();server.kill()}
