import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15355','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:15355/scripts/fixtures/veyra/')).ok)break;}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage();
 await page.addInitScript(()=>localStorage.setItem('lumina.chat.emoticons.v1','off'));
 await page.goto('http://127.0.0.1:15355/scripts/fixtures/veyra/');
 const input=page.getByPlaceholder('message');
 await input.pressSequentially(':> ');
 assert.equal(await input.inputValue(),'😏 ');
 await page.getByRole('button',{name:'channel'}).click();
 await input.fill(''); await input.pressSequentially(':> ');
 assert.equal(await input.inputValue(),'😏 ');
 await page.goto('http://127.0.0.1:15355/scripts/fixtures/account-settings/');
 await page.getByRole('button',{name:'Cài đặt cho Facebook thử nghiệm'}).click();
 assert.equal(await page.getByText('Tự đổi ký tự biểu cảm thành emoji').count(),0);
 assert.equal(await page.getByText(/Ví dụ gõ/).count(),0);
 console.log('PASS: legacy off ignored in Zalo and Messenger; obsolete setting hidden');
} finally {await browser?.close();server.kill()}
