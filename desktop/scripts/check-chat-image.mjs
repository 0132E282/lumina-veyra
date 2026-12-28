import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15324','--strictPort'],{stdio:'ignore'});let browser;
try {
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15324/scripts/fixtures/chat-image/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage({viewport:{width:800,height:700}}); await page.goto('http://127.0.0.1:15324/scripts/fixtures/chat-image/');
 for(const selector of ['[data-zalo] img','[data-channel] img']) {
   const img=page.locator(selector).first(); await img.evaluate(e=>e.decode());
   const size=await img.evaluate(e=>({width:e.clientWidth,height:e.clientHeight,nw:e.naturalWidth,nh:e.naturalHeight}));
   assert.ok(size.width>=300,`${selector} fills available width: ${JSON.stringify(size)}`);
   assert.ok(Math.abs(size.height/size.width-size.nh/size.nw)<0.02,`${selector} preserves full aspect ratio`);
 }
 await page.locator('[data-zalo] img').first().click(); await page.getByRole('dialog',{name:'Xem ảnh'}).waitFor();
 console.log('Long Zalo/channel images fill the bubble without cropping and open viewer');
} finally {await browser?.close();server.kill()}
