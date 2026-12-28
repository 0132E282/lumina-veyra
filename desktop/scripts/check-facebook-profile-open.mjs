import {chromium} from 'playwright-core';import {spawn} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15333','--strictPort'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15333/scripts/fixtures/facebook-open/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage({viewport:{width:800,height:600}});await page.goto('http://127.0.0.1:15333/scripts/fixtures/facebook-open/');
 await page.getByRole('button',{name:'Thêm tài khoản'}).click();const submit=page.getByRole('button',{name:'Đăng nhập'});assert.equal(await submit.isDisabled(),true);await page.getByLabel('Tên hồ sơ').fill('Công việc');await submit.click();await page.getByRole('status').getByText('Đang mở cửa sổ đăng nhập…').waitFor();
 assert.equal(await page.getByLabel('Tên hồ sơ').isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Đang mở…'}).isDisabled(),true);let calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,1);assert.equal(calls[0].command,'open_service_profile');assert.equal(calls[0].args.service,'facebook');const id=calls[0].args.id;
 await page.evaluate(()=>window.fail('Không mở được cửa sổ tài khoản.'));await page.getByRole('alert').getByText('Không mở được cửa sổ tài khoản.').waitFor();assert.equal(await page.getByLabel('Tên hồ sơ').inputValue(),'Công việc');
 await page.getByRole('button',{name:'Đăng nhập'}).click();calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,2);assert.equal(calls[1].args.id,id,'retry uses same saved profile');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('veyra.web.accounts.facebook')).length),1);
 await page.evaluate(()=>window.finish());await page.getByLabel('Tên hồ sơ').waitFor({state:'detached'});await page.getByText('Hồ sơ web riêng').waitFor();assert.equal(await page.getByLabel('Tên hồ sơ').count(),0);assert.equal(await page.getByRole('alert').count(),0);
 await page.goto('http://127.0.0.1:15333/scripts/fixtures/facebook-open/?web=1');assert.equal(await page.getByRole('button',{name:'Thêm tài khoản'}).isDisabled(),true);
 console.log('Facebook profile: pending, error, same-profile retry and browser limitation passed');
}finally{await browser?.close();server.kill()}
