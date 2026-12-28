import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15326','--strictPort'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15326/scripts/fixtures/zalo-sync/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage({viewport:{width:800,height:700}});await page.goto('http://127.0.0.1:15326/scripts/fixtures/zalo-sync/');
 await page.getByRole('button',{name:'Đồng bộ A'}).click();const dialog=page.getByRole('dialog',{name:'Trạng thái đồng bộ · A'});await dialog.waitFor();
 assert.equal(await page.evaluate(()=>window.phone||0),0);assert.equal(await page.evaluate(()=>window.refresh||0),0);
 await dialog.getByText(/chờ xác nhận/).waitFor();await dialog.getByRole('button',{name:'Đồng bộ lại'}).click();assert.equal(await page.evaluate(()=>window.refresh),1);
 await dialog.getByRole('button',{name:'Đóng'}).click();await page.getByRole('button',{name:'Đồng bộ B'}).click();const other=page.getByRole('dialog',{name:'Trạng thái đồng bộ · B'});await other.getByText('Chọn tài khoản này trong Hộp thư để quản lý đồng bộ.').waitFor();
 assert.equal(await other.getByRole('button',{name:/Đồng bộ lại|Đồng bộ từ điện thoại/}).count(),0);await other.getByRole('button',{name:'Đóng'}).click();
 await page.setViewportSize({width:390,height:700});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('Sync action: account scope, opt-in and responsive passed');
}finally{await browser?.close();server.kill()}
